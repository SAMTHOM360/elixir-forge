import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { computeSha256 } from '../freshness/file-freshness.js'
import {
  isSensitiveRelPath,
  resolveJailedPath,
  shouldIgnoreRelPath
} from '../security/folder-jail.js'
import { assertNotAborted } from '../types/contracts.js'
import { extractAstInfoFromTree, type FileAstInfo } from './symbol-extractor.js'
import { detectLanguageForFile, WasmAstLoader, type WasmLoaderOptions } from './wasm-loader.js'

export interface RankedRepoFile {
  file: FileAstInfo
  score: number
  inWeight: number
}

export interface RepoMapResult {
  markdown: string
  estimatedTokens: number
  targetTokens: number
  filesIndexed: number
  filesSkipped: number
  cacheHits: number
  rankedFiles: RankedRepoFile[]
}

export interface BuildRepoMapOptions {
  targetTokens?: number
  maxFiles?: number
  maxFileBytes?: number
  /** Optional subset of workspace-relative paths to prioritize (boosts their rank). */
  focusRelPaths?: string[]
  signal?: AbortSignal
}

const DEFAULT_TARGET_TOKENS = 2200
const DEFAULT_MAX_FILES = 400
const DEFAULT_MAX_FILE_BYTES = 512 * 1024

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

export function resolveImportSpecifier(
  fromRelPath: string,
  specifier: string,
  fileSet: Set<string>
): string | null {
  if (!specifier.startsWith('.')) {
    // Best-effort match for Go/Python/Rust module paths by trailing segment.
    const cleaned = specifier.replace(/::/g, '/').replace(/\./g, '/').replace(/^\/+/, '')
    if (!cleaned) return null
    for (const candidate of fileSet) {
      const noExt = candidate.replace(/\.[^.]+$/, '')
      if (noExt === cleaned || noExt.endsWith(`/${cleaned}`)) {
        return candidate
      }
    }
    return null
  }

  const baseDir = path.posix.dirname(fromRelPath)
  const rawTarget = path.posix.normalize(path.posix.join(baseDir, specifier))
  if (fileSet.has(rawTarget)) return rawTarget

  // NodeNext ESM maps './foo.js' -> './foo.ts' / './foo.tsx'.
  const withoutJs = rawTarget.replace(/\.(m|c)?js$/, '')
  const extensions = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs']
  for (const ext of extensions) {
    if (fileSet.has(`${withoutJs}${ext}`)) return `${withoutJs}${ext}`
    if (fileSet.has(`${rawTarget}${ext}`)) return `${rawTarget}${ext}`
  }
  for (const ext of ['.ts', '.tsx', '.js', '.jsx', '.py']) {
    const idx = path.posix.join(rawTarget, `index${ext}`)
    if (fileSet.has(idx)) return idx
    const idxNoJs = path.posix.join(withoutJs, `index${ext}`)
    if (fileSet.has(idxNoJs)) return idxNoJs
  }
  return null
}

/** Computes deterministic weighted PageRank scores over the file reference graph. */
export function rankFilesByGraph(
  files: FileAstInfo[],
  focusRelPaths: string[] = []
): RankedRepoFile[] {
  const n = files.length
  if (n === 0) return []

  const fileSet = new Set(files.map((f) => f.relPath))
  const exportedBySymbol = new Map<string, string[]>()
  for (const f of files) {
    for (const sym of f.symbols) {
      if (!sym.exported || sym.name.includes('.')) continue
      const list = exportedBySymbol.get(sym.name) ?? []
      list.push(f.relPath)
      exportedBySymbol.set(sym.name, list)
    }
  }

  // Outgoing weighted edges: source -> Map<target, weight>
  const outgoing = new Map<string, Map<string, number>>()
  const inWeight = new Map<string, number>()
  for (const f of files) {
    outgoing.set(f.relPath, new Map())
    inWeight.set(f.relPath, 0)
  }

  const addEdge = (from: string, to: string, weight: number) => {
    if (from === to) return
    const row = outgoing.get(from)!
    row.set(to, (row.get(to) ?? 0) + weight)
    inWeight.set(to, (inWeight.get(to) ?? 0) + weight)
  }

  for (const f of files) {
    for (const imp of f.imports) {
      const target = resolveImportSpecifier(f.relPath, imp.specifier, fileSet)
      if (target) {
        addEdge(f.relPath, target, 2.0 + imp.names.length * 0.25)
      }
    }
    for (const ident of f.referencedIdentifiers) {
      const owners = exportedBySymbol.get(ident)
      if (!owners || owners.length > 5) continue
      for (const owner of owners) {
        addEdge(f.relPath, owner, 0.5 / owners.length)
      }
    }
  }

  const focusSet = new Set(focusRelPaths)
  const damping = 0.85
  const scores = new Map<string, number>()
  const basePersonalization = new Map<string, number>()

  let totalP = 0
  for (const f of files) {
    const w = focusSet.has(f.relPath) ? 4.0 : 1.0
    basePersonalization.set(f.relPath, w)
    totalP += w
  }
  for (const f of files) {
    scores.set(f.relPath, (basePersonalization.get(f.relPath) ?? 1) / totalP)
  }

  for (let iter = 0; iter < 20; iter += 1) {
    const next = new Map<string, number>()
    let danglingMass = 0

    for (const f of files) {
      next.set(f.relPath, (1 - damping) * ((basePersonalization.get(f.relPath) ?? 1) / totalP))
      const row = outgoing.get(f.relPath)!
      if (row.size === 0) danglingMass += scores.get(f.relPath) ?? 0
    }

    for (const f of files) {
      const p = (basePersonalization.get(f.relPath) ?? 1) / totalP
      next.set(f.relPath, (next.get(f.relPath) ?? 0) + damping * danglingMass * p)

      const row = outgoing.get(f.relPath)!
      if (row.size === 0) continue
      let totalW = 0
      for (const w of row.values()) totalW += w
      const srcScore = scores.get(f.relPath) ?? 0
      for (const [target, w] of row.entries()) {
        next.set(target, (next.get(target) ?? 0) + damping * srcScore * (w / totalW))
      }
    }

    for (const [k, v] of next.entries()) scores.set(k, v)
  }

  return files
    .map((file) => ({
      file,
      score: scores.get(file.relPath) ?? 0,
      inWeight: inWeight.get(file.relPath) ?? 0
    }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      return a.file.relPath.localeCompare(b.file.relPath)
    })
}

function formatRepoMap(ranked: RankedRepoFile[], targetTokens: number): string {
  const maxChars = Math.max(120, targetTokens * 4)
  const header = '# AST RepoMap (reference-ranked, 0 LLM calls)\n'
  const chunks: string[] = [header]
  let usedChars = header.length

  for (const item of ranked) {
    const exported = item.file.symbols.filter((s) => s.exported)
    const chosen = exported.length > 0 ? exported : item.file.symbols.slice(0, 8)
    if (chosen.length === 0) continue

    const fileHeader = `\n## ${item.file.relPath}\n`
    if (usedChars + fileHeader.length >= maxChars) break

    const lines: string[] = []
    let blockChars = fileHeader.length
    for (const sym of chosen) {
      const line = `  L${sym.line}: ${sym.signature}\n`
      if (usedChars + blockChars + line.length > maxChars) {
        const marker = '  ...\n'
        if (usedChars + blockChars + marker.length <= maxChars) {
          lines.push(marker)
          blockChars += marker.length
        }
        break
      }
      lines.push(line)
      blockChars += line.length
    }

    if (lines.length === 0) break
    chunks.push(fileHeader, ...lines)
    usedChars += blockChars
  }

  return chunks.join('').trimEnd() + '\n'
}

export class WasmRepoMapBuilder {
  private readonly workspaceRoot: string
  private readonly loader: WasmAstLoader
  private readonly cache = new Map<string, FileAstInfo>()

  constructor(workspaceRoot: string, loaderOptions?: WasmLoaderOptions) {
    this.workspaceRoot = path.resolve(workspaceRoot)
    this.loader = new WasmAstLoader(loaderOptions)
  }

  clearCache(): void {
    this.cache.clear()
  }

  async parseSingleFile(rawRelPath: string, signal?: AbortSignal): Promise<FileAstInfo | null> {
    assertNotAborted(signal)
    const resolved = await resolveJailedPath(this.workspaceRoot, rawRelPath, { signal })
    const language = detectLanguageForFile(resolved.relPath)
    if (!language) return null

    const source = await readFile(resolved.absPath, 'utf8')
    assertNotAborted(signal)
    const contentSha256 = computeSha256(source)
    const cached = this.cache.get(resolved.relPath)
    if (cached && cached.contentSha256 === contentSha256) {
      return cached
    }

    const parsed = await this.loader.parseSource(language, source, signal)
    try {
      const info = extractAstInfoFromTree(resolved.relPath, language, source, parsed.tree)
      this.cache.set(resolved.relPath, info)
      return info
    } finally {
      parsed.dispose()
    }
  }

  private async collectCandidateFiles(
    maxFiles: number,
    maxFileBytes: number,
    signal?: AbortSignal
  ): Promise<{ files: string[]; skipped: number }> {
    const results: string[] = []
    let skipped = 0
    const queue: string[] = ['.']

    while (queue.length > 0 && results.length < maxFiles) {
      assertNotAborted(signal)
      const relDir = queue.shift()!
      const absDir = relDir === '.' ? this.workspaceRoot : path.join(this.workspaceRoot, ...relDir.split('/'))
      let entries
      try {
        entries = await readdir(absDir, { withFileTypes: true })
      } catch {
        skipped += 1
        continue
      }
      entries.sort((a, b) => a.name.localeCompare(b.name))
      for (const entry of entries) {
        const relChild = relDir === '.' ? entry.name : `${relDir}/${entry.name}`
        if (shouldIgnoreRelPath(relChild) || isSensitiveRelPath(relChild)) continue
        if (entry.isSymbolicLink()) {
          skipped += 1
          continue
        }
        if (entry.isDirectory()) {
          queue.push(relChild)
        } else if (entry.isFile()) {
          if (!detectLanguageForFile(relChild)) continue
          try {
            const st = await stat(path.join(absDir, entry.name))
            if (st.size > maxFileBytes) {
              skipped += 1
              continue
            }
          } catch {
            skipped += 1
            continue
          }
          results.push(relChild)
          if (results.length >= maxFiles) break
        }
      }
    }

    return { files: results, skipped }
  }

  async build(options: BuildRepoMapOptions = {}): Promise<RepoMapResult> {
    assertNotAborted(options.signal)
    const targetTokens = Math.max(64, options.targetTokens ?? DEFAULT_TARGET_TOKENS)
    const maxFiles = Math.max(1, options.maxFiles ?? DEFAULT_MAX_FILES)
    const maxFileBytes = Math.max(1024, options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES)

    const { files: candidates, skipped: scanSkipped } = await this.collectCandidateFiles(
      maxFiles,
      maxFileBytes,
      options.signal
    )
    const fileInfos: FileAstInfo[] = []
    let skipped = scanSkipped
    let cacheHits = 0

    const seen = new Set(candidates)
    for (const key of Array.from(this.cache.keys())) {
      if (!seen.has(key)) this.cache.delete(key)
    }

    for (const relPath of candidates) {
      assertNotAborted(options.signal)
      try {
        const prev = this.cache.get(relPath)
        const info = await this.parseSingleFile(relPath, options.signal)
        if (info) {
          if (prev && prev === info) cacheHits += 1
          fileInfos.push(info)
        } else {
          skipped += 1
        }
      } catch (err) {
        if ((err as { code?: string })?.code === 'ABORTED') throw err
        skipped += 1
      }
    }

    const rankedFiles = rankFilesByGraph(fileInfos, options.focusRelPaths)
    const markdown = formatRepoMap(rankedFiles, targetTokens)
    return {
      markdown,
      estimatedTokens: estimateTokens(markdown),
      targetTokens,
      filesIndexed: fileInfos.length,
      filesSkipped: skipped,
      cacheHits,
      rankedFiles
    }
  }
}
