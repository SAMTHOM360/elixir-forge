import { access } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Language, Parser, type Tree } from 'web-tree-sitter'
import { assertNotAborted, BrainError } from '../types/contracts.js'

export type SupportedLanguage = 'typescript' | 'tsx' | 'javascript' | 'python' | 'go' | 'rust'

const GRAMMAR_FILENAMES: Record<SupportedLanguage, string> = {
  typescript: 'tree-sitter-typescript.wasm',
  tsx: 'tree-sitter-tsx.wasm',
  javascript: 'tree-sitter-javascript.wasm',
  python: 'tree-sitter-python.wasm',
  go: 'tree-sitter-go.wasm',
  rust: 'tree-sitter-rust.wasm'
}

const EXTENSION_TO_LANGUAGE = new Map<string, SupportedLanguage>([
  ['.ts', 'typescript'],
  ['.mts', 'typescript'],
  ['.cts', 'typescript'],
  ['.tsx', 'tsx'],
  ['.js', 'javascript'],
  ['.mjs', 'javascript'],
  ['.cjs', 'javascript'],
  ['.jsx', 'javascript'],
  ['.py', 'python'],
  ['.go', 'go'],
  ['.rs', 'rust']
])

export interface WasmLoaderOptions {
  /** Explicit path to web-tree-sitter.wasm (useful for packaged Electron apps). */
  runtimeWasmPath?: string
  /** Explicit directory containing tree-sitter-<lang>.wasm grammar files. */
  grammarDir?: string
}

export interface ParsedTreeHandle {
  tree: Tree
  language: SupportedLanguage
  dispose: () => void
}

const requireFromHere = createRequire(import.meta.url)

export function detectLanguageForFile(relPath: string): SupportedLanguage | null {
  const ext = path.posix.extname(relPath).toLowerCase()
  return EXTENSION_TO_LANGUAGE.get(ext) ?? null
}

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath)
    return true
  } catch {
    return false
  }
}

async function findDirWalkingUp(startDir: string, relSegments: string[]): Promise<string | null> {
  let cursor = path.resolve(startDir)
  while (true) {
    const candidate = path.join(cursor, ...relSegments)
    if (await fileExists(candidate)) {
      return candidate
    }
    const parent = path.dirname(cursor)
    if (parent === cursor) return null
    cursor = parent
  }
}

async function resolveRuntimeWasmPath(override?: string): Promise<string> {
  if (override) {
    const resolved = path.resolve(override)
    if (await fileExists(resolved)) return resolved
    throw new BrainError('NOT_FOUND', `web-tree-sitter runtime WASM not found at "${resolved}"`) 
  }
  try {
    const resolved = requireFromHere.resolve('web-tree-sitter/web-tree-sitter.wasm')
    if (await fileExists(resolved)) return resolved
  } catch {
    // Fall through to ancestor walk (handles bundled/relocated layouts).
  }
  const moduleDir = path.dirname(fileURLToPath(import.meta.url))
  const walked = await findDirWalkingUp(moduleDir, [
    'node_modules',
    'web-tree-sitter',
    'web-tree-sitter.wasm'
  ])
  if (walked) return walked
  throw new BrainError(
    'NOT_FOUND',
    'Could not locate web-tree-sitter.wasm. Pass runtimeWasmPath when embedding in a packaged app.'
  )
}

async function resolveGrammarDir(override?: string): Promise<string> {
  if (override) {
    const resolved = path.resolve(override)
    if (await fileExists(resolved)) return resolved
    throw new BrainError('NOT_FOUND', `WASM grammar directory not found at "${resolved}"`) 
  }
  const moduleDir = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [moduleDir, process.cwd()]
  for (const base of candidates) {
    const found = await findDirWalkingUp(base, [
      'node_modules',
      '@vscode',
      'tree-sitter-wasm',
      'wasm'
    ])
    if (found) return found
  }
  throw new BrainError(
    'NOT_FOUND',
    'Could not locate @vscode/tree-sitter-wasm/wasm directory. Pass grammarDir when embedding in a packaged app.'
  )
}

export class WasmAstLoader {
  private readonly options: WasmLoaderOptions
  private initPromise: Promise<void> | null = null
  private resolvedGrammarDir: string | null = null
  private readonly languages = new Map<SupportedLanguage, Language>()
  private readonly loadingLanguages = new Map<SupportedLanguage, Promise<Language>>()

  constructor(options: WasmLoaderOptions = {}) {
    this.options = options
  }

  async ensureInitialized(signal?: AbortSignal): Promise<void> {
    assertNotAborted(signal)
    if (!this.initPromise) {
      this.initPromise = (async () => {
        const runtimeWasm = await resolveRuntimeWasmPath(this.options.runtimeWasmPath)
        this.resolvedGrammarDir = await resolveGrammarDir(this.options.grammarDir)
        await Parser.init({
          locateFile: () => runtimeWasm
        })
      })().catch((err) => {
        this.initPromise = null
        throw err
      })
    }
    await this.initPromise
    assertNotAborted(signal)
  }

  async getLanguage(lang: SupportedLanguage, signal?: AbortSignal): Promise<Language> {
    await this.ensureInitialized(signal)
    const cached = this.languages.get(lang)
    if (cached) return cached

    let inFlight = this.loadingLanguages.get(lang)
    if (!inFlight) {
      const grammarPath = path.join(this.resolvedGrammarDir!, GRAMMAR_FILENAMES[lang])
      inFlight = Language.load(grammarPath)
        .then((loaded) => {
          this.languages.set(lang, loaded)
          this.loadingLanguages.delete(lang)
          return loaded
        })
        .catch((err) => {
          this.loadingLanguages.delete(lang)
          throw new BrainError('IO_ERROR', `Failed to load WASM grammar for "${lang}"`, {
            cause: err
          })
        })
      this.loadingLanguages.set(lang, inFlight)
    }

    const loaded = await inFlight
    assertNotAborted(signal)
    return loaded
  }

  async parseSource(
    language: SupportedLanguage,
    source: string,
    signal?: AbortSignal
  ): Promise<ParsedTreeHandle> {
    const lang = await this.getLanguage(language, signal)
    const parser = new Parser()
    parser.setLanguage(lang)
    const tree = parser.parse(source)
    if (!tree) {
      parser.delete()
      throw new BrainError('IO_ERROR', `Tree-sitter failed to parse ${language} source.`)
    }

    let disposed = false
    return {
      tree,
      language,
      dispose: () => {
        if (disposed) return
        disposed = true
        tree.delete()
        parser.delete()
      }
    }
  }
}
