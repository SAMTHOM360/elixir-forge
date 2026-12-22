import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { CheckpointStore } from '../src/core/checkpoints'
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
})
