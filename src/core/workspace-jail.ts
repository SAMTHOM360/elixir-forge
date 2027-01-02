import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { detectEol, type LineEnding } from './eol'

export const DEFAULT_MAX_TREE_ENTRIES = 2000
export const DEFAULT_MAX_TREE_DEPTH = 10
export const DEFAULT_MAX_FILE_BYTES = 512 * 1024 // 512 KB

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'dist-electron',
  'out',
  'release',
  'build',
  'coverage',
  '.vite',
  '.cache',
  '.elixir-forge',
  '.elixir-brain',
  '__pycache__',
  '.venv',
  'venv'
])

const IGNORED_FILES = new Set(['.DS_Store', 'Thumbs.db', 'Desktop.ini'])

const SENSITIVE_NAME_PATTERNS: RegExp[] = [
  /^\.env$/i,
  /^\.env\.(?!example$|sample$|template$).+/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /^id_rsa(\.pub)?$/i,
  /^id_ed25519(\.pub)?$/i,
  /^credentials(\.json)?$/i,
  /secret/i
]

export interface JailEntry {
  name: string
  relPath: string
  kind: 'file' | 'dir'
  size?: number
  tokenEstimate?: number
  sensitive?: boolean
  children?: JailEntry[]
}

export interface JailTreeResult {
  entries: JailEntry[]
  totalFiles: number
  truncated: boolean
}

export interface JailFileResult {
  relPath: string
  content: string
  eol: LineEnding
  byteSize: number
  tokenEstimate: number
  sensitive: boolean
}

export interface JailSearchMatch {
  relPath: string
  line: number
  text: string
}

export interface JailSearchResult {
  matches: JailSearchMatch[]
  searchedFiles: number
  truncated: boolean
}

export interface LineRange {
  start: number
  end: number
}

export interface SlicedContentResult {
  sliced: string
  ranges: LineRange[]
  totalLines: number
  tokenEstimate: number
}

export class JailError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'JailError'
  }
}

/** Rough fast token estimate (approx. 4 UTF-8 bytes per token). */
export function estimateTokens(byteSize: number): number {
  if (byteSize <= 0) return 0
  return Math.ceil(byteSize / 4)
}

/**
 * Normalizes a workspace-relative path to POSIX '/' format and rejects
 * absolute paths, Windows drive letters, UNC paths, null bytes, and '..' escapes.
 */
export function normalizeRelPath(rawPath: string): string {
  if (typeof rawPath !== 'string') {
    throw new JailError('Path must be a string.')
  }
  if (rawPath.includes('\0')) {
    throw new JailError('Path contains null byte.')
  }

  const replaced = rawPath.replace(/\\/g, '/').trim()
  if (replaced === '' || replaced === '.') {
    return ''
  }
  if (replaced.startsWith('/') || /^[a-zA-Z]:/.test(replaced)) {
    throw new JailError(`Absolute paths are not allowed: "${rawPath}"`) 
  }

  const normalized = path.posix.normalize(replaced).replace(/^\.\//, '').replace(/\/$/, '')
  if (normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) {
    throw new JailError(`Path escapes workspace jail: "${rawPath}"`)
  }
  if (normalized === '.') {
    return ''
  }
  return normalized
}

/** Checks whether targetReal sits inside rootReal without prefix-collision bugs. */
export function isPathInsideRoot(
  rootReal: string,
  targetReal: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  const pathApi = platform === 'win32' ? path.win32 : path.posix
  let rootResolved = pathApi.resolve(rootReal)
  let targetResolved = pathApi.resolve(targetReal)

  if (platform === 'win32') {
    rootResolved = rootResolved.toLowerCase()
    targetResolved = targetResolved.toLowerCase()
  }

  if (rootResolved === targetResolved) return true
  const rootWithSep = rootResolved.endsWith(pathApi.sep)
    ? rootResolved
    : `${rootResolved}${pathApi.sep}`
  return targetResolved.startsWith(rootWithSep)
}

/** Returns true for files/directories excluded from default workspace tree scans. */
export function shouldIgnoreEntry(name: string, kind: 'file' | 'dir'): boolean {
  if (kind === 'dir') {
    return IGNORED_DIRS.has(name)
  }
  return IGNORED_FILES.has(name)
}

/** Returns true for files that commonly hold secrets/credentials. */
export function isSensitiveFile(name: string): boolean {
  return SENSITIVE_NAME_PATTERNS.some((pattern) => pattern.test(name))
}

async function resolveNearestExistingRealpath(candidate: string): Promise<{ existing: string; tail: string[] }> {
  const tail: string[] = []
  let current = candidate
  while (true) {
    try {
      const existing = await realpath(current)
      return { existing, tail }
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code !== 'ENOENT') throw err
      const parent = path.dirname(current)
      if (parent === current) {
        throw new JailError(`Cannot resolve path: "${candidate}"`)
      }
      tail.unshift(path.basename(current))
      current = parent
    }
  }
}

/**
 * Resolves a workspace-relative path against rootDir and guarantees via realpath
 * that neither '..' segments nor symlinks escape the jailed root directory.
 */
export async function assertInsideJail(
  rootDir: string,
  rawRelPath: string
): Promise<{ absPath: string; relPath: string; rootReal: string }> {
  const rootReal = await realpath(rootDir)
  const relPath = normalizeRelPath(rawRelPath)
  const candidate = relPath ? path.resolve(rootReal, ...relPath.split('/')) : rootReal

  if (!isPathInsideRoot(rootReal, candidate)) {
    throw new JailError(`Path escapes workspace jail: "${rawRelPath}"`)
  }

  const { existing, tail } = await resolveNearestExistingRealpath(candidate)
  if (!isPathInsideRoot(rootReal, existing)) {
    throw new JailError(`Symlink escapes workspace jail: "${rawRelPath}"`)
  }

  const absPath = tail.length > 0 ? path.join(existing, ...tail) : existing
  if (!isPathInsideRoot(rootReal, absPath)) {
    throw new JailError(`Resolved path escapes workspace jail: "${rawRelPath}"`)
  }

  return { absPath, relPath, rootReal }
}

/** Builds a sorted, ignored-filtered, jail-safe workspace file tree. */
export async function buildFileTree(
  rootDir: string,
  options: { maxEntries?: number; maxDepth?: number } = {}
): Promise<JailTreeResult> {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_TREE_ENTRIES
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_TREE_DEPTH
  const rootReal = await realpath(rootDir)

  let seenEntries = 0
  let totalFiles = 0
  let truncated = false

  async function walk(dirAbs: string, dirRel: string, depth: number): Promise<JailEntry[]> {
    if (depth > maxDepth || seenEntries >= maxEntries) {
      truncated = true
      return []
    }

    const dirents = await readdir(dirAbs, { withFileTypes: true })
    dirents.sort((a, b) => {
      const aDir = a.isDirectory()
      const bDir = b.isDirectory()
      if (aDir !== bDir) return aDir ? -1 : 1
      return a.name.localeCompare(b.name)
    })

    const result: JailEntry[] = []

    for (const dirent of dirents) {
      if (seenEntries >= maxEntries) {
        truncated = true
        break
      }

      const name = dirent.name
      const entryRel = dirRel ? `${dirRel}/${name}` : name
      const entryAbs = path.join(dirAbs, name)

      // Resolve symlinks safely and skip anything escaping the jail.
      if (dirent.isSymbolicLink()) {
        let targetReal: string
        try {
          targetReal = await realpath(entryAbs)
        } catch {
          continue
        }
        if (!isPathInsideRoot(rootReal, targetReal)) {
          continue
        }
        const targetStat = await stat(targetReal).catch(() => null)
        if (!targetStat) continue
        if (targetStat.isDirectory()) {
          // Skip symlinked directories to avoid cyclic traversal.
          continue
        }
        if (shouldIgnoreEntry(name, 'file')) continue
        seenEntries += 1
        totalFiles += 1
        result.push({
          name,
          relPath: entryRel,
          kind: 'file',
          size: targetStat.size,
          tokenEstimate: estimateTokens(targetStat.size),
          sensitive: isSensitiveFile(name)
        })
        continue
      }

      if (dirent.isDirectory()) {
        if (shouldIgnoreEntry(name, 'dir')) continue
        seenEntries += 1
        const children = await walk(entryAbs, entryRel, depth + 1)
        result.push({
          name,
          relPath: entryRel,
          kind: 'dir',
          children
        })
        continue
      }

      if (!dirent.isFile()) continue
      if (shouldIgnoreEntry(name, 'file')) continue

      const info = await lstat(entryAbs).catch(() => null)
      if (!info) continue

      seenEntries += 1
      totalFiles += 1
      result.push({
        name,
        relPath: entryRel,
        kind: 'file',
        size: info.size,
        tokenEstimate: estimateTokens(info.size),
        sensitive: isSensitiveFile(name)
      })
    }

    return result
  }

  const entries = await walk(rootReal, '', 0)
  return { entries, totalFiles, truncated }
}

/**
 * Safely reads a UTF-8 text file inside the workspace jail while detecting
 * its original line ending and rejecting binary or oversized files.
 */
export async function readTextPreserveEol(
  rootDir: string,
  rawRelPath: string,
  maxBytes: number = DEFAULT_MAX_FILE_BYTES
): Promise<JailFileResult> {
  const { absPath, relPath } = await assertInsideJail(rootDir, rawRelPath)
  if (!relPath) {
    throw new JailError('Cannot read workspace root as a file.')
  }

  const fileStat = await stat(absPath)
  if (!fileStat.isFile()) {
    throw new JailError(`Target is not a regular file: "${relPath}"`)
  }
  if (fileStat.size > maxBytes) {
    throw new JailError(
      `File exceeds read limit (${fileStat.size} bytes > ${maxBytes} bytes): "${relPath}"`
    )
  }

  const buf = await readFile(absPath)
  if (buf.includes(0)) {
    throw new JailError(`Binary files are not supported as text context: "${relPath}"`)
  }

  const content = buf.toString('utf8')
  const eol = detectEol(content)
  return {
    relPath,
    content,
    eol,
    byteSize: buf.byteLength,
    tokenEstimate: estimateTokens(buf.byteLength),
    sensitive: isSensitiveFile(path.posix.basename(relPath))
  }
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob
    .trim()
    .replace(/\\/g, '/')
    .replace(/[.+^${}()|[\]]/g, '\\$&')
    .replace(/\*\*/g, '<<GLOBSTAR>>')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/<<GLOBSTAR>>/g, '.*')
  return new RegExp(`(^|/)${escaped}$`, 'i')
}

/**
 * Searches UTF-8 non-sensitive files inside the workspace jail using literal
 * case-insensitive substring matching (safe across Ubuntu 22 & Windows 11).
 */
export async function searchInWorkspace(
  rootDir: string,
  query: string,
  options: { include?: string; maxResults?: number; maxLineChars?: number } = {}
): Promise<JailSearchResult> {
  const trimmed = query.trim()
  if (!trimmed) {
    return { matches: [], searchedFiles: 0, truncated: false }
  }

  const maxResults = options.maxResults ?? 60
  const maxLineChars = options.maxLineChars ?? 220
  const includeRe = options.include ? globToRegExp(options.include) : null
  const needle = trimmed.toLowerCase()

  const tree = await buildFileTree(rootDir)
  const files: string[] = []

  function collect(nodes: JailEntry[]): void {
    for (const node of nodes) {
      if (node.kind === 'dir' && node.children) {
        collect(node.children)
      } else if (node.kind === 'file' && !node.sensitive) {
        if (!includeRe || includeRe.test(node.relPath)) {
          files.push(node.relPath)
        }
      }
    }
  }
  collect(tree.entries)

  const matches: JailSearchMatch[] = []
  let searchedFiles = 0
  let truncated = false

  for (const relPath of files) {
    if (matches.length >= maxResults) {
      truncated = true
      break
    }
    let file: JailFileResult
    try {
      file = await readTextPreserveEol(rootDir, relPath)
    } catch {
      continue // Skip binary or oversized files silently.
    }
    searchedFiles += 1
    const lines = file.content.split(/\r?\n/)
    for (let idx = 0; idx < lines.length; idx += 1) {
      const lineText = lines[idx]
      if (lineText.toLowerCase().includes(needle)) {
        const cropped =
          lineText.length > maxLineChars ? `${lineText.slice(0, maxLineChars)}...` : lineText
        matches.push({
          relPath,
          line: idx + 1,
          text: cropped
        })
        if (matches.length >= maxResults) {
          truncated = true
          break
        }
      }
    }
  }

  return { matches, searchedFiles, truncated }
}

/**
 * Parses a 1-based line-range string like "1-40, 2600-2648" or "55" into
 * sorted, non-overlapping clamped ranges within [1, totalLines].
 */
export function parseLineRanges(spec: string, totalLines: number): LineRange[] {
  if (!spec || totalLines <= 0) return []
  const rawRanges: LineRange[] = []

  for (const token of spec.split(',')) {
    const part = token.trim()
    if (!part) continue
    const match = /^(\d+)(?:\s*[-:]\s*(\d+))?$/.exec(part)
    if (!match) continue
    const a = Number.parseInt(match[1], 10)
    const b = match[2] ? Number.parseInt(match[2], 10) : a
    if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) continue
    const start = Math.max(1, Math.min(a, b, totalLines))
    const end = Math.min(totalLines, Math.max(a, b))
    if (start <= end) {
      rawRanges.push({ start, end })
    }
  }

  if (rawRanges.length === 0) return []
  rawRanges.sort((x, y) => x.start - y.start || x.end - y.end)

  const merged: LineRange[] = [rawRanges[0]]
  for (let i = 1; i < rawRanges.length; i += 1) {
    const prev = merged[merged.length - 1]
    const curr = rawRanges[i]
    if (curr.start <= prev.end + 1) {
      prev.end = Math.max(prev.end, curr.end)
    } else {
      merged.push(curr)
    }
  }
  return merged
}

/** Slices file content by line-range spec and formats clean line-numbered excerpts. */
export function sliceContentByLineRanges(content: string, spec: string): SlicedContentResult {
  const lines = content.split(/\r?\n/)
  const totalLines = lines.length
  const ranges = parseLineRanges(spec, totalLines)

  if (ranges.length === 0) {
    return {
      sliced: content,
      ranges: [],
      totalLines,
      tokenEstimate: estimateTokens(Buffer.byteLength(content, 'utf8'))
    }
  }

  const chunks: string[] = []
  for (const r of ranges) {
    const header = `// [lines ${r.start}-${r.end} of ${totalLines}]`
    const body = lines
      .slice(r.start - 1, r.end)
      .map((line, idx) => `${r.start + idx}: ${line}`)
      .join('\n')
    chunks.push(`${header}\n${body}`)
  }

  const sliced = chunks.join('\n\n')
  return {
    sliced,
    ranges,
    totalLines,
    tokenEstimate: estimateTokens(Buffer.byteLength(sliced, 'utf8'))
  }
}
