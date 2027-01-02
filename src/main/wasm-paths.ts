import { app } from 'electron'
import { ElixirBrain, type WasmLoaderOptions } from 'elixir-brain'
import { resolveWasmOptionsFromEnv } from '@core/brain-wasm-paths'

export function resolvePackagedWasmOptions(): WasmLoaderOptions {
  return resolveWasmOptionsFromEnv({
    isPackaged: app.isPackaged,
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath
  })
}

export function createStandaloneElixirBrain(
  workspaceRoot: string,
  brainDir?: string
): ElixirBrain {
  return new ElixirBrain({
    workspaceRoot,
    ...(brainDir ? { brainDir } : {}),
    wasmOptions: resolvePackagedWasmOptions()
  })
}
