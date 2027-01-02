import { existsSync } from 'node:fs'
import path from 'node:path'
import type { WasmLoaderOptions } from 'elixir-brain'

export interface ResolveWasmEnv {
  isPackaged: boolean
  appPath: string
  resourcesPath: string
  cwd?: string
  pathExists?: (targetPath: string) => boolean
}

function findExistingWalkingUp(
  startDir: string,
  relSegments: string[],
  pathExists: (targetPath: string) => boolean
): string | null {
  let cursor = path.resolve(startDir)
  while (true) {
    const candidate = path.join(cursor, ...relSegments)
    if (pathExists(candidate)) {
      return candidate
    }
    const parent = path.dirname(cursor)
    if (parent === cursor) return null
    cursor = parent
  }
}

/**
 * Resolves WASM runtime and tree-sitter grammar paths for ElixirBrain across
 * dev (`node_modules`) and packaged Electron (`process.resourcesPath/wasm`) layouts.
 */
export function resolveWasmOptionsFromEnv(env: ResolveWasmEnv): WasmLoaderOptions {
  const pathExists = env.pathExists ?? existsSync

  if (env.isPackaged) {
    const wasmDir = path.join(env.resourcesPath, 'wasm')
    return {
      runtimeWasmPath: path.join(wasmDir, 'web-tree-sitter.wasm'),
      grammarDir: wasmDir
    }
  }

  const bases = [env.appPath, env.cwd ?? process.cwd()].filter(Boolean)
  let runtimeWasmPath: string | undefined
  let grammarDir: string | undefined

  for (const base of bases) {
    if (!runtimeWasmPath) {
      runtimeWasmPath =
        findExistingWalkingUp(
          base,
          ['node_modules', 'web-tree-sitter', 'web-tree-sitter.wasm'],
          pathExists
        ) ?? undefined
    }
    if (!grammarDir) {
      grammarDir =
        findExistingWalkingUp(
          base,
          ['node_modules', '@vscode', 'tree-sitter-wasm', 'wasm'],
          pathExists
        ) ?? undefined
    }
    if (runtimeWasmPath && grammarDir) break
  }

  return {
    ...(runtimeWasmPath ? { runtimeWasmPath } : {}),
    ...(grammarDir ? { grammarDir } : {})
  }
}
