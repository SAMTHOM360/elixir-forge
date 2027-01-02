import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ElixirBrain } from 'elixir-brain'
import { resolveWasmOptionsFromEnv } from '../src/core/brain-wasm-paths'
import { CheckpointStore } from '../src/core/checkpoints'
import {
  syncCheckpointRestoreFreshness,
  syncStagingAcceptFreshness,
  type StagingAcceptFreshnessItem
} from '../src/core/memory-store'
import { StagingQueue } from '../src/core/staging-queue'
import { JailError } from '../src/core/workspace-jail'

describe('StagingQueue & CheckpointStore', () => {
  it('stages create/modify/delete, preserves CRLF, applies atomically, and rolls back cleanly', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'elixir-forge-stage-'))
    const queue = new StagingQueue()
    const checkpoints = new CheckpointStore()

    try {
      await writeFile(path.join(root, 'win.txt'), 'alpha\r\nbeta\r\n', 'utf8')
      await writeFile(path.join(root, 'remove-me.txt'), 'bye\n', 'utf8')

      // Jail escape blocked
      await assert.rejects(
        () => queue.stage(root, { relPath: '../escape.txt', kind: 'create', proposedContent: 'x', source: 'test' }),
        JailError
      )

      const mod = await queue.stage(root, {
        relPath: 'win.txt',
        kind: 'modify',
        proposedContent: 'alpha\nbeta-updated\ngamma\n',
        source: 'claude-1'
      })
      assert.equal(mod.originalEol, 'crlf')

      // Re-staging the same path replaces the previous pending entry
      const mod2 = await queue.stage(root, {
        relPath: 'win.txt',
        kind: 'modify',
        proposedContent: 'alpha\nbeta-v2\n',
        source: 'ai-studio'
      })
      assert.equal((await queue.list(root)).length, 1)
      assert.equal(mod2.source, 'ai-studio')

      const created = await queue.stage(root, {
        relPath: 'nested/new-file.ts',
        kind: 'create',
        proposedContent: 'export const ok = true\n',
        source: 'qwen'
      })

      const deleted = await queue.stage(root, {
        relPath: 'remove-me.txt',
        kind: 'delete',
        source: 'glm'
      })

      // Disk must be completely untouched before accept!
      assert.equal(await readFile(path.join(root, 'win.txt'), 'utf8'), 'alpha\r\nbeta\r\n')
      assert.equal(await readFile(path.join(root, 'remove-me.txt'), 'utf8'), 'bye\n')

      const result = await queue.accept(root, [mod2.id, created.id, deleted.id], checkpoints)
      assert.equal(result.applied.length, 3)
      assert.equal((await queue.list(root)).length, 0)

      // Verify CRLF preserved on win.txt
      assert.equal(await readFile(path.join(root, 'win.txt'), 'utf8'), 'alpha\r\nbeta-v2\r\n')
      assert.equal(
        await readFile(path.join(root, 'nested', 'new-file.ts'), 'utf8'),
        'export const ok = true\n'
      )
      await assert.rejects(() => readFile(path.join(root, 'remove-me.txt'), 'utf8'))

      const listed = await checkpoints.list(root)
      assert.equal(listed.length, 1)
      assert.equal(listed[0].id, result.checkpoint.id)

      // Rollback restores modified + deleted bytes and removes created file
      const rolledBack = await checkpoints.restore(root, result.checkpoint.id)
      assert.equal(rolledBack.restored.length, 2)
      assert.equal(rolledBack.removed.length, 1)
      assert.equal(await readFile(path.join(root, 'win.txt'), 'utf8'), 'alpha\r\nbeta\r\n')
      assert.equal(await readFile(path.join(root, 'remove-me.txt'), 'utf8'), 'bye\n')
      await assert.rejects(() => readFile(path.join(root, 'nested', 'new-file.ts'), 'utf8'))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('detects disk conflicts and refuses partial apply', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'elixir-forge-conflict-'))
    const queue = new StagingQueue()
    const checkpoints = new CheckpointStore()

    try {
      await writeFile(path.join(root, 'a.txt'), 'one\n', 'utf8')
      await writeFile(path.join(root, 'b.txt'), 'two\n', 'utf8')

      const editA = await queue.stage(root, {
        relPath: 'a.txt',
        kind: 'modify',
        proposedContent: 'one-ai\n',
        source: 'claude-1'
      })
      const editB = await queue.stage(root, {
        relPath: 'b.txt',
        kind: 'modify',
        proposedContent: 'two-ai\n',
        source: 'claude-1'
      })

      // User edits b.txt directly outside ElixirForge
      await writeFile(path.join(root, 'b.txt'), 'two-manual\n', 'utf8')

      const list = await queue.list(root)
      const listedB = list.find((e) => e.id === editB.id)
      assert.equal(listedB?.conflict, true)

      await assert.rejects(() => queue.accept(root, [editA.id, editB.id], checkpoints), /conflict/i)

      // Neither file should have been overwritten
      assert.equal(await readFile(path.join(root, 'a.txt'), 'utf8'), 'one\n')
      assert.equal(await readFile(path.join(root, 'b.txt'), 'utf8'), 'two-manual\n')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('syncs SHA-256 + AST symbolSha256 freshness on staging accept (ai/user/delete) and checkpoint restore', async () => {
    const root = await realpath(await mkdtemp(path.join(tmpdir(), 'elixir-forge-stage-fresh-')))
    const queue = new StagingQueue()
    const checkpoints = new CheckpointStore()
    const brain = new ElixirBrain({
      workspaceRoot: root,
      wasmOptions: resolveWasmOptionsFromEnv({
        isPackaged: false,
        appPath: path.resolve(__dirname),
        resourcesPath: ''
      })
    })

    try {
      await mkdir(path.join(root, 'src'), { recursive: true })
      await writeFile(path.join(root, 'src', 'mod.ts'), 'export function calc(n: number): number { return n }\n', 'utf8')
      await writeFile(path.join(root, 'src', 'old.ts'), 'export const legacy = true\n', 'utf8')
      await brain.open()

      await brain.markFileRead('src/mod.ts', { includeSymbolHash: true })
      await brain.markFileRead('src/old.ts', { includeSymbolHash: true })
      const baseSym = (await brain.checkFileFreshness('src/mod.ts')).symbolSha256
      assert.ok(baseSym)

      const eMod = await queue.stage(root, {
        relPath: 'src/mod.ts',
        kind: 'modify',
        proposedContent: 'export function calc(n: number, scale = 2): number { return n * scale }\n',
        source: 'editor'
      })
      const eCreate = await queue.stage(root, {
        relPath: 'src/created.ts',
        kind: 'create',
        proposedContent: 'export const created = 42\n',
        source: 'claude-1'
      })
      const eDel = await queue.stage(root, {
        relPath: 'src/old.ts',
        kind: 'delete',
        source: 'claude-1'
      })

      const meta = new Map<string, StagingAcceptFreshnessItem>([
        [eMod.relPath, { kind: eMod.kind, source: eMod.source }],
        [eCreate.relPath, { kind: eCreate.kind, source: eCreate.source }],
        [eDel.relPath, { kind: eDel.kind, source: eDel.source }]
      ])

      const accepted = await queue.accept(root, [eMod.id, eCreate.id, eDel.id], checkpoints)
      await syncStagingAcceptFreshness(brain, accepted.applied, meta)

      const modAfterAccept = await brain.checkFileFreshness('src/mod.ts')
      assert.equal(modAfterAccept.status, 'fresh')
      assert.equal(modAfterAccept.lastEditor, 'user')
      assert.ok(modAfterAccept.symbolSha256 && modAfterAccept.symbolSha256 !== baseSym)

      const createAfterAccept = await brain.checkFileFreshness('src/created.ts')
      assert.equal(createAfterAccept.status, 'fresh')
      assert.equal(createAfterAccept.lastEditor, 'ai')
      assert.ok(createAfterAccept.symbolSha256)

      // Deleted file was forgotten cleanly instead of raising a false deleted alert
      assert.equal((await brain.checkFileFreshness('src/old.ts')).status, 'untracked')
      assert.equal((await brain.getStaleAlerts()).length, 0)

      // External disk drift marks file stale
      await writeFile(path.join(root, 'src', 'mod.ts'), 'export function calc(): number { return 0 }\n', 'utf8')
      assert.equal((await brain.checkFileFreshness('src/mod.ts')).status, 'stale')
      assert.equal((await brain.getStaleAlerts()).map((a) => a.relPath).includes('src/mod.ts'), true)

      // Checkpoint restore re-hashes restored files as 'user' and forgets removed files
      const restored = await checkpoints.restore(root, accepted.checkpoint.id)
      await syncCheckpointRestoreFreshness(brain, restored.restored, restored.removed)

      const modRestored = await brain.checkFileFreshness('src/mod.ts')
      assert.equal(modRestored.status, 'fresh')
      assert.equal(modRestored.lastEditor, 'user')
      assert.equal(modRestored.symbolSha256, baseSym)

      const oldRestored = await brain.checkFileFreshness('src/old.ts')
      assert.equal(oldRestored.status, 'fresh')
      assert.equal(oldRestored.lastEditor, 'user')
      assert.ok(oldRestored.symbolSha256)

      assert.equal((await brain.checkFileFreshness('src/created.ts')).status, 'untracked')
      assert.equal((await brain.getStaleAlerts()).length, 0)
    } finally {
      brain.close()
      await rm(root, { recursive: true, force: true })
    }
  })
})
