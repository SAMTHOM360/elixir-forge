import { execFile } from 'node:child_process'
import {
  copyFile,
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  realpath,
  rm,
  rmdir,
  symlink,
  unlink
} from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { computeSha256 } from '../freshness/file-freshness.js'
import { isPathInsideRoot, normalizeRelPath, resolveJailedPath } from '../security/folder-jail.js'
import { atomicWriteJson, readJsonSafe } from '../storage/atomic-jsonl.js'
import { assertNotAborted, BrainError } from '../types/contracts.js'

const execFileAsync = promisify(execFile)

export type ProvisionMode = 'copy' | 'symlink' | 'auto' | 'skip'
export type WorktreeMergeStrategy = 'no-ff' | 'ff-only' | 'squash'

export interface WorktreeProvisionPolicy {
  /** Policy for untracked .env / .env.* files (excluding .env.example/.sample/.template). Default: 'copy'. */
  envFiles?: ProvisionMode
  /** Policy for untracked lockfiles (package-lock.json, pnpm-lock.yaml, yarn.lock, Cargo.lock, etc.). Default: 'copy'. */
  lockfiles?: ProvisionMode
  /** Policy for dependency directories (node_modules, .venv). Default: 'auto' (symlink/junction). */
  dependencyDirs?: ProvisionMode
  /** Explicit workspace-relative untracked paths (files or directories) to provision into worktree. */
  extraUntrackedPaths?: string[]
  /** Provision mode for extraUntrackedPaths. Default: 'copy'. */
  extraUntrackedMode?: ProvisionMode
  /** Fallback to copy when OS blocks file symlinks (e.g. Windows EPERM without Developer Mode). Default: true. */
  fallbackToCopyOnEperm?: boolean
}

export interface ProvisionedPathRecord {
  relPath: string
  kind: 'symlink' | 'copy'
  category: 'env' | 'lockfile' | 'deps' | 'untracked'
  initialSha256?: string
}

export interface ManagedWorktreeRecord {
  taskId: string
  branchName: string
  baseBranch?: string
  baseCommit: string
  worktreePath: string
  ownedFiles: string[]
  provisioned: ProvisionedPathRecord[]
  status: 'active' | 'merged' | 'cleaned'
  mergeCommitSha?: string
  createdAt: string
  updatedAt: string
}

export interface CreateWorktreeOptions {
  taskId: string
  ownedFiles: string[]
  branchName?: string
  baseRef?: string
  provisionPolicy?: WorktreeProvisionPolicy
  signal?: AbortSignal
}

export interface WorktreeDiffReport {
  taskId: string
  worktreePath: string
  branchName: string
  baseCommit: string
  changedFiles: string[]
  committedFiles: string[]
  uncommittedFiles: string[]
  untrackedFiles: string[]
  deletedFiles: string[]
  ownershipCompliant: boolean
  ownershipViolations: string[]
}

export interface MergeWorktreeOptions {
  strategy?: WorktreeMergeStrategy
  autoCommitDirty?: boolean
  commitMessage?: string
  enforceOwnedFiles?: boolean
  cleanup?: boolean
  deleteBranch?: boolean
  signal?: AbortSignal
}

export interface MergeWorktreeResult {
  taskId: string
  branchName: string
  baseCommit: string
  mergeCommitSha: string
  mergedFiles: string[]
  deletedFiles: string[]
  cleanedUp: boolean
}

export interface GitWorktreeEntry {
  worktreePath: string
  headSha?: string
  branch?: string
  bare: boolean
  prunable: boolean
  taskId?: string
  status?: ManagedWorktreeRecord['status']
}

interface PersistedWorktreesFile {
  schemaVersion: 1
  records: Record<string, ManagedWorktreeRecord>
}

const KNOWN_LOCKFILES = new Set([
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lockb',
  'bun.lock',
  'Cargo.lock',
  'poetry.lock',
  'uv.lock'
])

const KNOWN_DEPENDENCY_DIRS = ['node_modules', '.venv']

interface GitExecResult {
  stdout: string
  stderr: string
  exitCode: number
}

function sanitizeSegment(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  if (!cleaned) {
    throw new BrainError('VALIDATION_ERROR', `Invalid worktree/branch identifier: "${raw}"`)
  }
  return cleaned
}

function isEnvFileForProvision(name: string): boolean {
  const lower = name.toLowerCase()
  if (lower === '.env.example' || lower === '.env.sample' || lower === '.env.template') {
    return false
  }
  return lower === '.env' || lower.startsWith('.env.')
}

export function isRelPathOwned(relPath: string, ownedFiles: string[]): boolean {
  for (const owned of ownedFiles) {
    if (relPath === owned || (owned !== '.' && relPath.startsWith(`${owned}/`))) {
      return true
    }
  }
  return false
}

async function pathExistsLstat(targetPath: string): Promise<import('node:fs').Stats | null> {
  try {
    return await lstat(targetPath)
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return null
    throw err
  }
}

async function removeSymlinkOrJunction(targetPath: string): Promise<void> {
  const st = await pathExistsLstat(targetPath)
  if (!st) return
  if (st.isSymbolicLink()) {
    try {
      await unlink(targetPath)
      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code === 'EPERM' || code === 'EISDIR') {
        await rmdir(targetPath)
        return
      }
      throw err
    }
  }
  await rm(targetPath, { recursive: true, force: true })
}

async function runGit(
  cwd: string,
  args: string[],
  signal?: AbortSignal,
  allowFailure = false
): Promise<GitExecResult> {
  assertNotAborted(signal)
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      signal
    })
    return { stdout, stderr, exitCode: 0 }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new BrainError('ABORTED', 'Git operation aborted.', { cause: err })
    }
    const execErr = err as NodeJS.ErrnoException & {
      code?: number | string
      stdout?: string
      stderr?: string
    }
    if (allowFailure && typeof execErr.code === 'number') {
      return {
        stdout: execErr.stdout ?? '',
        stderr: execErr.stderr ?? '',
        exitCode: execErr.code
      }
    }
    const detail = execErr.stderr?.trim() || execErr.stdout?.trim() || execErr.message
    throw new BrainError('IO_ERROR', `git ${args.join(' ')} failed: ${detail}`, { cause: err })
  }
}

function parseNulList(raw: string): string[] {
  if (!raw) return []
  return raw
    .split('\0')
    .map((s) => s.trim())
    .filter(Boolean)
}

function parseNameStatusZ(raw: string): Array<{ status: string; paths: string[] }> {
  if (!raw) return []
  const tokens = raw.split('\0')
  const entries: Array<{ status: string; paths: string[] }> = []
  let i = 0
  while (i < tokens.length) {
    const status = tokens[i]
    i += 1
    if (!status) continue
    if (status.startsWith('R') || status.startsWith('C')) {
      const oldPath = tokens[i] ?? ''
      const newPath = tokens[i + 1] ?? ''
      i += 2
      entries.push({
        status,
        paths: [oldPath, newPath].filter(Boolean)
      })
    } else {
      const p = tokens[i] ?? ''
      i += 1
      if (p) entries.push({ status, paths: [p] })
    }
  }
  return entries
}

export class WorktreeManager {
  private readonly workspaceRoot: string
  private readonly brainDir: string
  private readonly worktreesDir: string
  private readonly storePath: string
  private readonly records = new Map<string, ManagedWorktreeRecord>()
  private loaded = false

  constructor(workspaceRoot: string, brainDir: string, worktreesDir?: string) {
    this.workspaceRoot = path.resolve(workspaceRoot)
    this.brainDir = path.resolve(brainDir)
    this.worktreesDir = worktreesDir
      ? path.resolve(worktreesDir)
      : path.join(this.brainDir, 'worktrees')
    this.storePath = path.join(this.brainDir, 'worktrees.json')
  }

  async load(signal?: AbortSignal): Promise<void> {
    assertNotAborted(signal)
    const data = await readJsonSafe<PersistedWorktreesFile>(
      this.storePath,
      { schemaVersion: 1, records: {} },
      signal
    )
    this.records.clear()
    if (data && typeof data === 'object' && data.records && typeof data.records === 'object') {
      for (const [taskId, rec] of Object.entries(data.records)) {
        if (rec && typeof rec.worktreePath === 'string' && typeof rec.branchName === 'string') {
          this.records.set(taskId, structuredClone(rec))
        }
      }
    }
    this.loaded = true
  }

  private assertLoaded(): void {
    if (!this.loaded) {
      throw new BrainError('NOT_INITIALIZED', 'WorktreeManager must be loaded before use.')
    }
  }

  private async save(signal?: AbortSignal): Promise<void> {
    const obj: Record<string, ManagedWorktreeRecord> = {}
    for (const key of Array.from(this.records.keys()).sort()) {
      const rec = this.records.get(key)
      if (rec) obj[key] = rec
    }
    await atomicWriteJson(this.storePath, { schemaVersion: 1, records: obj }, signal)
  }

  getRecord(taskId: string): ManagedWorktreeRecord | undefined {
    this.assertLoaded()
    const rec = this.records.get(taskId)
    return rec ? structuredClone(rec) : undefined
  }

  getActiveCount(): number {
    let count = 0
    for (const rec of this.records.values()) {
      if (rec.status === 'active') count += 1
    }
    return count
  }

  private async assertGitRepoWithHead(signal?: AbortSignal): Promise<{ headSha: string; branch?: string }> {
    const inside = await runGit(this.workspaceRoot, ['rev-parse', '--is-inside-work-tree'], signal, true)
    if (inside.exitCode !== 0 || inside.stdout.trim() !== 'true') {
      throw new BrainError(
        'NOT_INITIALIZED',
        `Workspace is not a git repository: "${this.workspaceRoot}"`
      )
    }
    const head = await runGit(this.workspaceRoot, ['rev-parse', '--verify', 'HEAD'], signal, true)
    if (head.exitCode !== 0) {
      throw new BrainError(
        'NOT_INITIALIZED',
        'Git repository has no HEAD commit yet. Create an initial commit before using worktrees.'
      )
    }
    const branchRes = await runGit(
      this.workspaceRoot,
      ['symbolic-ref', '--quiet', '--short', 'HEAD'],
      signal,
      true
    )
    const branch = branchRes.exitCode === 0 ? branchRes.stdout.trim() : undefined
    return {
      headSha: head.stdout.trim(),
      ...(branch ? { branch } : {})
    }
  }

  private async getGitIdentityFallbackFlags(cwd: string, signal?: AbortSignal): Promise<string[]> {
    const flags: string[] = []
    const nameRes = await runGit(cwd, ['config', '--get', 'user.name'], signal, true)
    if (nameRes.exitCode !== 0 || !nameRes.stdout.trim()) {
      flags.push('-c', 'user.name=ElixirBrain')
    }
    const emailRes = await runGit(cwd, ['config', '--get', 'user.email'], signal, true)
    if (emailRes.exitCode !== 0 || !emailRes.stdout.trim()) {
      flags.push('-c', 'user.email=elixir-brain@local')
    }
    return flags
  }

  async getDirtyTrackedAndOwnedFiles(signal?: AbortSignal): Promise<string[]> {
    await this.assertGitRepoWithHead(signal)
    const unstaged = await runGit(this.workspaceRoot, ['diff', '--name-only', '-z', 'HEAD'], signal)
    const staged = await runGit(
      this.workspaceRoot,
      ['diff', '--name-only', '--cached', '-z'],
      signal
    )
    const untracked = await runGit(
      this.workspaceRoot,
      ['ls-files', '--others', '--exclude-standard', '-z'],
      signal
    )
    const all = new Set<string>([
      ...parseNulList(unstaged.stdout),
      ...parseNulList(staged.stdout),
      ...parseNulList(untracked.stdout)
    ])

    const brainRel = isPathInsideRoot(this.workspaceRoot, this.brainDir)
      ? normalizeRelPath(path.relative(this.workspaceRoot, this.brainDir) || '.')
      : null

    const out: string[] = []
    for (const raw of all) {
      const norm = normalizeRelPath(raw)
      if (brainRel && brainRel !== '.' && (norm === brainRel || norm.startsWith(`${brainRel}/`))) {
        continue
      }
      out.push(norm)
    }
    return out.sort()
  }

  private async provisionSinglePath(
    worktreePath: string,
    relPath: string,
    category: ProvisionedPathRecord['category'],
    mode: ProvisionMode,
    fallbackToCopyOnEperm: boolean,
    signal?: AbortSignal
  ): Promise<ProvisionedPathRecord | null> {
    if (mode === 'skip') return null
    const resolved = await resolveJailedPath(this.workspaceRoot, relPath, { signal })
    const srcStat = await pathExistsLstat(resolved.absPath)
    if (!srcStat) return null

    const dstResolved = await resolveJailedPath(worktreePath, resolved.relPath, {
      allowInternalDir: false,
      signal
    })
    const existingDst = await pathExistsLstat(dstResolved.absPath)
    // Do not clobber files already checked out by git HEAD in the worktree.
    if (existingDst) return null

    await mkdir(path.dirname(dstResolved.absPath), { recursive: true })
    const isDir = srcStat.isDirectory()
    const effectiveMode: 'copy' | 'symlink' =
      mode === 'auto' ? (isDir ? 'symlink' : 'copy') : mode

    if (effectiveMode === 'symlink') {
      const symType: 'file' | 'dir' | 'junction' = isDir
        ? process.platform === 'win32'
          ? 'junction'
          : 'dir'
        : 'file'
      try {
        await symlink(resolved.absPath, dstResolved.absPath, symType)
        return {
          relPath: resolved.relPath,
          kind: 'symlink',
          category
        }
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code
        if (fallbackToCopyOnEperm && (code === 'EPERM' || code === 'EACCES' || code === 'ENOTSUP')) {
          // Fall back to copy cleanly (common on Windows 11 without Developer Mode for file symlinks).
        } else {
          throw new BrainError(
            'IO_ERROR',
            `Failed to symlink "${resolved.relPath}" into worktree`,
            { cause: err }
          )
        }
      }
    }

    if (isDir) {
      await cp(resolved.absPath, dstResolved.absPath, { recursive: true })
      return {
        relPath: resolved.relPath,
        kind: 'copy',
        category
      }
    }

    const buf = await readFile(resolved.absPath)
    assertNotAborted(signal)
    await copyFile(resolved.absPath, dstResolved.absPath)
    return {
      relPath: resolved.relPath,
      kind: 'copy',
      category,
      initialSha256: computeSha256(buf)
    }
  }

  private async provisionWorktree(
    worktreePath: string,
    policy: WorktreeProvisionPolicy | undefined,
    signal?: AbortSignal
  ): Promise<ProvisionedPathRecord[]> {
    const envMode = policy?.envFiles ?? 'copy'
    const lockMode = policy?.lockfiles ?? 'copy'
    const depsMode = policy?.dependencyDirs ?? 'auto'
    const extraMode = policy?.extraUntrackedMode ?? 'copy'
    const fallbackToCopy = policy?.fallbackToCopyOnEperm ?? true

    const provisioned: ProvisionedPathRecord[] = []
    const seen = new Set<string>()

    const tryProvision = async (
      relPath: string,
      category: ProvisionedPathRecord['category'],
      mode: ProvisionMode
    ) => {
      const cleanRel = normalizeRelPath(relPath)
      if (seen.has(cleanRel)) return
      const rec = await this.provisionSinglePath(
        worktreePath,
        cleanRel,
        category,
        mode,
        fallbackToCopy,
        signal
      )
      if (rec) {
        seen.add(cleanRel)
        provisioned.push(rec)
      }
    }

    const rootEntries = await readdir(this.workspaceRoot, { withFileTypes: true })
    rootEntries.sort((a, b) => a.name.localeCompare(b.name))

    for (const entry of rootEntries) {
      assertNotAborted(signal)
      if (entry.isFile() && isEnvFileForProvision(entry.name)) {
        await tryProvision(entry.name, 'env', envMode)
      } else if (entry.isFile() && KNOWN_LOCKFILES.has(entry.name)) {
        await tryProvision(entry.name, 'lockfile', lockMode)
      } else if (entry.isDirectory() && KNOWN_DEPENDENCY_DIRS.includes(entry.name)) {
        await tryProvision(entry.name, 'deps', depsMode)
      }
    }

    for (const extra of policy?.extraUntrackedPaths ?? []) {
      await tryProvision(extra, 'untracked', extraMode)
    }

    return provisioned
  }

  async createWorktree(
    options: CreateWorktreeOptions
  ): Promise<ManagedWorktreeRecord> {
    this.assertLoaded()
    assertNotAborted(options.signal)

    const taskId = options.taskId.trim()
    if (!taskId) {
      throw new BrainError('VALIDATION_ERROR', 'Worktree creation requires a non-empty taskId.')
    }

    const existing = this.records.get(taskId)
    if (existing && existing.status === 'active') {
      const existsOnDisk = await pathExistsLstat(existing.worktreePath)
      if (existsOnDisk) {
        throw new BrainError(
          'CONFLICT',
          `Active worktree already exists for task "${taskId}" at "${existing.worktreePath}".`
        )
      }
    }

    const repoHead = await this.assertGitRepoWithHead(options.signal)
    const baseRef = options.baseRef?.trim() || 'HEAD'
    const baseCommitRes = await runGit(
      this.workspaceRoot,
      ['rev-parse', '--verify', baseRef],
      options.signal
    )
    const baseCommit = baseCommitRes.stdout.trim()

    const safeId = sanitizeSegment(taskId)
    const branchName = options.branchName?.trim() || `eb/swarm/${safeId}`
    const branchExists = await runGit(
      this.workspaceRoot,
      ['show-ref', '--verify', '--quiet', `refs/heads/${branchName}`],
      options.signal,
      true
    )
    if (branchExists.exitCode === 0) {
      throw new BrainError(
        'CONFLICT',
        `Git branch "${branchName}" already exists. Clean up or specify a distinct branchName.`
      )
    }

    const worktreePath = path.resolve(this.worktreesDir, safeId)
    if (await pathExistsLstat(worktreePath)) {
      throw new BrainError(
        'CONFLICT',
        `Worktree directory already exists on disk: "${worktreePath}"`
      )
    }

    await mkdir(this.worktreesDir, { recursive: true })
    await runGit(
      this.workspaceRoot,
      ['worktree', 'add', '-b', branchName, worktreePath, baseCommit],
      options.signal
    )

    const ownedFiles = Array.from(
      new Set(options.ownedFiles.map((p) => normalizeRelPath(p)))
    ).sort()

    let provisioned: ProvisionedPathRecord[] = []
    try {
      provisioned = await this.provisionWorktree(
        worktreePath,
        options.provisionPolicy,
        options.signal
      )
    } catch (err) {
      await runGit(this.workspaceRoot, ['worktree', 'remove', '--force', worktreePath], undefined, true)
      await runGit(this.workspaceRoot, ['branch', '-D', branchName], undefined, true)
      throw err
    }

    const now = new Date().toISOString()
    const record: ManagedWorktreeRecord = {
      taskId,
      branchName,
      ...(repoHead.branch ? { baseBranch: repoHead.branch } : {}),
      baseCommit,
      worktreePath,
      ownedFiles,
      provisioned,
      status: 'active',
      createdAt: now,
      updatedAt: now
    }

    this.records.set(taskId, record)
    await this.save(options.signal)
    return structuredClone(record)
  }

  async listWorktrees(signal?: AbortSignal): Promise<GitWorktreeEntry[]> {
    this.assertLoaded()
    await this.assertGitRepoWithHead(signal)
    const res = await runGit(this.workspaceRoot, ['worktree', 'list', '--porcelain'], signal)

    const byRealPath = new Map<string, ManagedWorktreeRecord>()
    for (const rec of this.records.values()) {
      const rp = await realpath(rec.worktreePath).catch(() => path.resolve(rec.worktreePath))
      byRealPath.set(rp, rec)
    }

    const entries: GitWorktreeEntry[] = []
    const blocks = res.stdout.trim().split(/\r?\n\r?\n/)
    for (const block of blocks) {
      if (!block.trim()) continue
      let wtPath = ''
      let headSha: string | undefined
      let branch: string | undefined
      let bare = false
      let prunable = false

      for (const rawLine of block.split(/\r?\n/)) {
        const line = rawLine.trim()
        if (line.startsWith('worktree ')) {
          wtPath = line.slice('worktree '.length).trim()
        } else if (line.startsWith('HEAD ')) {
          headSha = line.slice('HEAD '.length).trim()
        } else if (line.startsWith('branch ')) {
          branch = line.slice('branch '.length).trim().replace(/^refs\/heads\//, '')
        } else if (line === 'bare') {
          bare = true
        } else if (line.startsWith('prunable')) {
          prunable = true
        }
      }
      if (!wtPath) continue
      const rp = await realpath(wtPath).catch(() => path.resolve(wtPath))
      const matched = byRealPath.get(rp)
      entries.push({
        worktreePath: wtPath,
        ...(headSha ? { headSha } : {}),
        ...(branch ? { branch } : {}),
        bare,
        prunable,
        ...(matched ? { taskId: matched.taskId, status: matched.status } : {})
      })
    }

    return entries
  }

  private async isUnchangedProvisionedPath(
    record: ManagedWorktreeRecord,
    relPath: string,
    signal?: AbortSignal
  ): Promise<boolean> {
    const prov = record.provisioned.find((p) => p.relPath === relPath)
    if (!prov) return false

    const dstPath = path.resolve(record.worktreePath, ...relPath.split('/'))
    const st = await pathExistsLstat(dstPath)
    if (!st) return false

    if (prov.kind === 'symlink') {
      if (!st.isSymbolicLink()) return false
      const target = await readlink(dstPath)
      const absTarget = path.resolve(path.dirname(dstPath), target)
      const expectedSrc = path.resolve(this.workspaceRoot, ...relPath.split('/'))
      const realTarget = await realpath(absTarget).catch(() => absTarget)
      const realExpected = await realpath(expectedSrc).catch(() => expectedSrc)
      return realTarget === realExpected
    }

    if (prov.initialSha256 && st.isFile()) {
      const buf = await readFile(dstPath)
      assertNotAborted(signal)
      return computeSha256(buf) === prov.initialSha256
    }

    return false
  }

  private async removeUnchangedProvisionedArtifacts(
    record: ManagedWorktreeRecord,
    signal?: AbortSignal
  ): Promise<void> {
    for (const prov of record.provisioned) {
      assertNotAborted(signal)
      const dstPath = path.resolve(record.worktreePath, ...prov.relPath.split('/'))
      if (prov.kind === 'symlink') {
        const st = await pathExistsLstat(dstPath)
        if (st?.isSymbolicLink()) {
          await removeSymlinkOrJunction(dstPath)
        }
      } else if (prov.initialSha256) {
        const unchanged = await this.isUnchangedProvisionedPath(record, prov.relPath, signal)
        if (unchanged) {
          await rm(dstPath, { force: true })
        }
      }
    }
  }

  async inspectWorktreeDiff(
    taskId: string,
    signal?: AbortSignal
  ): Promise<WorktreeDiffReport> {
    this.assertLoaded()
    assertNotAborted(signal)
    const record = this.records.get(taskId)
    if (!record) {
      throw new BrainError('NOT_FOUND', `No managed worktree registered for task "${taskId}".`)
    }
    if (!(await pathExistsLstat(record.worktreePath))) {
      throw new BrainError(
        'NOT_FOUND',
        `Worktree directory for task "${taskId}" does not exist: "${record.worktreePath}"`
      )
    }

    const committedRes = await runGit(
      record.worktreePath,
      ['diff', '--name-status', '-z', `${record.baseCommit}..HEAD`],
      signal
    )
    const uncommittedRes = await runGit(
      record.worktreePath,
      ['diff', '--name-status', '-z', 'HEAD'],
      signal
    )
    const untrackedRes = await runGit(
      record.worktreePath,
      ['ls-files', '--others', '--exclude-standard', '-z'],
      signal
    )

    const committedEntries = parseNameStatusZ(committedRes.stdout)
    const uncommittedEntries = parseNameStatusZ(uncommittedRes.stdout)

    const committedFiles = new Set<string>()
    const uncommittedFiles = new Set<string>()
    const deletedFiles = new Set<string>()

    for (const entry of committedEntries) {
      for (const p of entry.paths) {
        const norm = normalizeRelPath(p)
        committedFiles.add(norm)
        if (entry.status.startsWith('D')) deletedFiles.add(norm)
      }
      if (entry.status.startsWith('R') && entry.paths[0]) {
        deletedFiles.add(normalizeRelPath(entry.paths[0]))
      }
    }

    for (const entry of uncommittedEntries) {
      for (const p of entry.paths) {
        const norm = normalizeRelPath(p)
        uncommittedFiles.add(norm)
        if (entry.status.startsWith('D')) deletedFiles.add(norm)
      }
      if (entry.status.startsWith('R') && entry.paths[0]) {
        deletedFiles.add(normalizeRelPath(entry.paths[0]))
      }
    }

    const untrackedFiles = new Set<string>()
    for (const raw of parseNulList(untrackedRes.stdout)) {
      const norm = normalizeRelPath(raw)
      if (await this.isUnchangedProvisionedPath(record, norm, signal)) {
        continue
      }
      untrackedFiles.add(norm)
    }

    // Also catch edits to gitignored provisioned files (e.g., .env or lockfiles) outside ownedFiles[].
    for (const prov of record.provisioned) {
      if (prov.kind !== 'copy' || !prov.initialSha256) continue
      const dstPath = path.resolve(record.worktreePath, ...prov.relPath.split('/'))
      const st = await pathExistsLstat(dstPath)
      if (st?.isFile() && !(await this.isUnchangedProvisionedPath(record, prov.relPath, signal))) {
        untrackedFiles.add(prov.relPath)
      }
    }

    const allChanged = new Set<string>([
      ...committedFiles,
      ...uncommittedFiles,
      ...untrackedFiles
    ])

    // Conservatively union committed, uncommitted, and untracked changes so reverted edits stay audited.
    const changedList = Array.from(allChanged).sort()
    const violations = changedList.filter((rel) => !isRelPathOwned(rel, record.ownedFiles))

    return {
      taskId: record.taskId,
      worktreePath: record.worktreePath,
      branchName: record.branchName,
      baseCommit: record.baseCommit,
      changedFiles: changedList,
      committedFiles: Array.from(committedFiles).sort(),
      uncommittedFiles: Array.from(uncommittedFiles).sort(),
      untrackedFiles: Array.from(untrackedFiles).sort(),
      deletedFiles: Array.from(deletedFiles).sort(),
      ownershipCompliant: violations.length === 0,
      ownershipViolations: violations
    }
  }

  async getCompactDiffText(
    taskId: string,
    options?: { signal?: AbortSignal }
  ): Promise<{ diffText: string; report: WorktreeDiffReport }> {
    const report = await this.inspectWorktreeDiff(taskId, options?.signal)
    const record = this.records.get(taskId)!

    const trackedDiffRes = await runGit(
      record.worktreePath,
      ['diff', '--no-color', '-U3', record.baseCommit],
      options?.signal
    )
    const chunks: string[] = []
    if (trackedDiffRes.stdout.trim()) {
      chunks.push(trackedDiffRes.stdout.trimEnd())
    }

    // Include concise previews for newly created untracked files inside ownership scope.
    for (const untrackedRel of report.untrackedFiles) {
      assertNotAborted(options?.signal)
      const abs = path.resolve(record.worktreePath, ...untrackedRel.split('/'))
      try {
        const content = await readFile(abs, 'utf8')
        const lines = content.split(/\r?\n/).slice(0, 120)
        chunks.push(
          [
            `diff --git a/${untrackedRel} b/${untrackedRel}`,
            'new file mode 100644',
            `--- /dev/null`,
            `+++ b/${untrackedRel}`,
            `@@ -0,0 +1,${lines.length} @@`,
            ...lines.map((l) => `+${l}`)
          ].join('\n')
        )
      } catch {
        chunks.push(`New binary/unreadable file: ${untrackedRel}`)
      }
    }

    return {
      diffText: chunks.join('\n\n'),
      report
    }
  }

  async mergeWorktree(
    taskId: string,
    options: MergeWorktreeOptions = {}
  ): Promise<MergeWorktreeResult> {
    this.assertLoaded()
    assertNotAborted(options.signal)

    const record = this.records.get(taskId)
    if (!record) {
      throw new BrainError('NOT_FOUND', `No managed worktree registered for task "${taskId}".`)
    }
    if (record.status !== 'active') {
      throw new BrainError(
        'CONFLICT',
        `Worktree for task "${taskId}" is "${record.status}" and cannot be merged.`
      )
    }

    const report = await this.inspectWorktreeDiff(taskId, options.signal)
    if (options.enforceOwnedFiles !== false && !report.ownershipCompliant) {
      throw new BrainError(
        'CONFLICT',
        `Worktree for task "${taskId}" edited files outside ownedFiles[]: [${report.ownershipViolations.join(', ')}].`
      )
    }

    const autoCommitDirty = options.autoCommitDirty ?? true
    if (report.uncommittedFiles.length > 0 || report.untrackedFiles.length > 0) {
      if (!autoCommitDirty) {
        throw new BrainError(
          'CONFLICT',
          `Worktree for task "${taskId}" has uncommitted changes and autoCommitDirty=false.`
        )
      }
      await this.removeUnchangedProvisionedArtifacts(record, options.signal)
      await runGit(record.worktreePath, ['add', '-A'], options.signal)
      const identityFlags = await this.getGitIdentityFallbackFlags(
        record.worktreePath,
        options.signal
      )
      const commitMsg =
        options.commitMessage?.trim() || `swarm(${record.taskId}): apply verified task changes`
      await runGit(
        record.worktreePath,
        [...identityFlags, 'commit', '-m', commitMsg],
        options.signal
      )
    }

    // Recompute exact committed file diff on the worktree branch vs baseCommit.
    const branchDiffRes = await runGit(
      record.worktreePath,
      ['diff', '--name-status', '-z', `${record.baseCommit}..HEAD`],
      options.signal
    )
    const branchEntries = parseNameStatusZ(branchDiffRes.stdout)
    const mergedFilesSet = new Set<string>()
    const deletedFilesSet = new Set<string>()
    for (const entry of branchEntries) {
      for (const p of entry.paths) {
        const norm = normalizeRelPath(p)
        mergedFilesSet.add(norm)
        if (entry.status.startsWith('D')) deletedFilesSet.add(norm)
      }
      if (entry.status.startsWith('R') && entry.paths[0]) {
        deletedFilesSet.add(normalizeRelPath(entry.paths[0]))
      }
    }
    const mergedFiles = Array.from(mergedFilesSet).sort()
    const deletedFiles = Array.from(deletedFilesSet).sort()

    // Ensure root repo doesn't have conflicting dirty files overlapping mergedFiles.
    if (mergedFiles.length > 0) {
      const rootDirty = await this.getDirtyTrackedAndOwnedFiles(options.signal)
      const overlap = mergedFiles.filter((f) => rootDirty.includes(f))
      if (overlap.length > 0) {
        throw new BrainError(
          'CONFLICT',
          `Base workspace has dirty changes conflicting with worktree "${taskId}": [${overlap.join(', ')}].`
        )
      }
    }

    let mergeCommitSha: string
    if (mergedFiles.length === 0) {
      mergeCommitSha = (
        await runGit(this.workspaceRoot, ['rev-parse', 'HEAD'], options.signal)
      ).stdout.trim()
    } else {
      const strategy = options.strategy ?? 'no-ff'
      const identityFlags = await this.getGitIdentityFallbackFlags(
        this.workspaceRoot,
        options.signal
      )

      let mergeRes: GitExecResult
      if (strategy === 'ff-only') {
        mergeRes = await runGit(
          this.workspaceRoot,
          ['merge', '--ff-only', record.branchName],
          options.signal,
          true
        )
      } else if (strategy === 'squash') {
        mergeRes = await runGit(
          this.workspaceRoot,
          ['merge', '--squash', record.branchName],
          options.signal,
          true
        )
        if (mergeRes.exitCode === 0) {
          try {
            await runGit(
              this.workspaceRoot,
              [
                ...identityFlags,
                'commit',
                '-m',
                options.commitMessage?.trim() || `Merge swarm task ${record.taskId}`
              ],
              options.signal
            )
          } catch (commitErr) {
            await runGit(this.workspaceRoot, ['reset', '--merge'], undefined, true)
            throw commitErr
          }
        }
      } else {
        mergeRes = await runGit(
          this.workspaceRoot,
          [
            ...identityFlags,
            'merge',
            '--no-ff',
            record.branchName,
            '-m',
            options.commitMessage?.trim() || `Merge swarm task ${record.taskId}`
          ],
          options.signal,
          true
        )
      }

      if (mergeRes.exitCode !== 0) {
        // Squash merges never create MERGE_HEAD, so reset --merge is required to clear conflicts cleanly.
        const abortArgs = strategy === 'squash' ? ['reset', '--merge'] : ['merge', '--abort']
        await runGit(this.workspaceRoot, abortArgs, undefined, true)
        const detail = mergeRes.stderr.trim() || mergeRes.stdout.trim() || 'Merge conflict'
        throw new BrainError(
          'CONFLICT',
          `Failed to merge worktree branch "${record.branchName}" for task "${taskId}": ${detail}`
        )
      }

      mergeCommitSha = (
        await runGit(this.workspaceRoot, ['rev-parse', 'HEAD'], options.signal)
      ).stdout.trim()
    }

    record.status = 'merged'
    record.mergeCommitSha = mergeCommitSha
    record.updatedAt = new Date().toISOString()
    await this.save(options.signal)

    let cleanedUp = false
    if (options.cleanup !== false) {
      await this.cleanupWorktree(taskId, {
        deleteBranch: options.deleteBranch ?? true,
        signal: options.signal
      })
      cleanedUp = true
    }

    return {
      taskId: record.taskId,
      branchName: record.branchName,
      baseCommit: record.baseCommit,
      mergeCommitSha,
      mergedFiles,
      deletedFiles,
      cleanedUp
    }
  }

  async cleanupWorktree(
    taskId: string,
    options?: { deleteBranch?: boolean; signal?: AbortSignal }
  ): Promise<ManagedWorktreeRecord> {
    this.assertLoaded()
    assertNotAborted(options?.signal)

    const record = this.records.get(taskId)
    if (!record) {
      throw new BrainError('NOT_FOUND', `No managed worktree registered for task "${taskId}".`)
    }

    // Remove provisioned symlinks/junctions safely first so neither git nor rm follows them.
    for (const prov of record.provisioned) {
      const dstPath = path.resolve(record.worktreePath, ...prov.relPath.split('/'))
      await removeSymlinkOrJunction(dstPath).catch(() => {})
    }

    if (await pathExistsLstat(record.worktreePath)) {
      const removeRes = await runGit(
        this.workspaceRoot,
        ['worktree', 'remove', '--force', record.worktreePath],
        options?.signal,
        true
      )
      if (removeRes.exitCode !== 0 && (await pathExistsLstat(record.worktreePath))) {
        await rm(record.worktreePath, { recursive: true, force: true })
      }
    }
    await runGit(this.workspaceRoot, ['worktree', 'prune'], options?.signal, true)

    if (options?.deleteBranch !== false) {
      await runGit(this.workspaceRoot, ['branch', '-D', record.branchName], options?.signal, true)
    }

    record.status = 'cleaned'
    record.updatedAt = new Date().toISOString()
    await this.save(options?.signal)
    return structuredClone(record)
  }
}
