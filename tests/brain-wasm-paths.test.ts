import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ElixirBrain } from 'elixir-brain'
import { resolveWasmOptionsFromEnv } from '../src/core/brain-wasm-paths'

describe('brain-wasm-paths', () => {
  it('resolves packaged resources/wasm paths when app is packaged', () => {
    const resourcesPath = path.join('/opt', 'ElixirForge', 'resources')
    const opts = resolveWasmOptionsFromEnv({
      isPackaged: true,
      appPath: path.join(resourcesPath, 'app.asar'),
      resourcesPath
    })
    assert.equal(opts.runtimeWasmPath, path.join(resourcesPath, 'wasm', 'web-tree-sitter.wasm'))
    assert.equal(opts.grammarDir, path.join(resourcesPath, 'wasm'))
  })

  it('walks up from dev appPath to locate node_modules WASM assets and parses TS via ElixirBrain', async () => {
    const opts = resolveWasmOptionsFromEnv({
      isPackaged: false,
      appPath: path.resolve(__dirname),
      resourcesPath: ''
    })
    assert.ok(opts.runtimeWasmPath?.endsWith('web-tree-sitter.wasm'))
    assert.ok(opts.grammarDir?.endsWith('wasm'))

    const wsRoot = await mkdtemp(path.join(tmpdir(), 'elixir-forge-brain-wasm-'))
    const brain = new ElixirBrain({
      workspaceRoot: wsRoot,
      wasmOptions: opts
    })
    try {
      await mkdir(path.join(wsRoot, 'src'), { recursive: true })
      await writeFile(
        path.join(wsRoot, 'src', 'sample.ts'),
        'export function greet(name: string): string { return `hi ${name}` }\n',
        'utf8'
      )
      const summary = await brain.open()
      assert.equal(summary.workspaceRoot, path.resolve(wsRoot))
      const map = await brain.buildRepoMap({ targetTokens: 600 })
      assert.equal(map.filesIndexed, 1)
      assert.match(map.markdown, /greet/)
    } finally {
      brain.close()
      await rm(wsRoot, { recursive: true, force: true })
    }
  })
})
