import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { BrainError, ElixirBrain, findOwnedFileConflicts } from '../src/index.js'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('TaskDagStore Beads-style dependency DAG', () => {
  it('detects exact and directory-prefix ownedFiles conflicts', () => {
    assert.deepEqual(
      findOwnedFileConflicts(['src/ast'], ['src/ast/repo-map.ts']),
      ['src/ast']
    )
    assert.deepEqual(
      findOwnedFileConflicts(['src/a.ts'], ['src/a.ts']),
      ['src/a.ts']
    )
    assert.deepEqual(
      findOwnedFileConflicts(['src/ast'], ['src/ast-utils/helper.ts']),
      []
    )
  })

  it('enforces missing deps, cycle detection, ownedFiles exclusivity, and clean persistence', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'eb-dag-'))
    tempDirs.push(root)

    const brain = new ElixirBrain({ workspaceRoot: root })
    await brain.open()

    const tA = await brain.createTask({
      id: 'contracts',
      title: 'Freeze DTO contracts',
      ownedFiles: ['src/types/contracts.ts']
    })
    const tB = await brain.createTask({
      id: 'worker-ui',
      title: 'Build UI against contracts',
      deps: ['contracts'],
      ownedFiles: ['src/ui/panel.ts']
    })
    const tOverlap = await brain.createTask({
      id: 'parallel-conflict',
      title: 'Touches contracts directory concurrently',
      ownedFiles: ['src/types']
    })
    const tDisjoint = await brain.createTask({
      id: 'worker-docs',
      title: 'Write independent docs',
      ownedFiles: ['docs/guide.md']
    })

    assert.equal(tA.status, 'ready')
    assert.equal(tB.status, 'pending')
    assert.equal(tOverlap.status, 'ready')
    assert.equal(tDisjoint.status, 'ready')

    // Missing dependency rejected.
    await assert.rejects(
      () => brain.createTask({ id: 'bad-dep', title: 'Bad', deps: ['does-not-exist'] }),
      (err: unknown) => err instanceof BrainError && err.code === 'NOT_FOUND'
    )

    // 3-node transitive cycle rejected: contracts -> tC -> worker-ui -> contracts.
    await brain.createTask({ id: 't-c', title: 'Middle', deps: ['worker-ui'] })
    await assert.rejects(
      () => brain.updateTaskDeps('contracts', ['t-c']),
      (err: unknown) => err instanceof BrainError && err.code === 'CONFLICT'
    )

    // Direct self-cycle rejected.
    await assert.rejects(
      () => brain.updateTaskDeps('contracts', ['contracts']),
      (err: unknown) => err instanceof BrainError && err.code === 'CONFLICT'
    )

    // Claiming 'contracts' blocks 'parallel-conflict' (directory/file overlap) but allows 'worker-docs'.
    await brain.claimTask('contracts', { worker: 'gemini-a', worktreePath: '.wt/contracts' })
    const readyWhileClaimed = brain.getReadyTasks().map((t) => t.id)
    assert.deepEqual(readyWhileClaimed, ['worker-docs'])

    await assert.rejects(
      () => brain.claimTask('parallel-conflict', { worker: 'claude-b' }),
      (err: unknown) => err instanceof BrainError && err.code === 'CONFLICT'
    )
    await assert.rejects(
      () => brain.claimTask('worker-ui', { worker: 'claude-b' }),
      (err: unknown) => err instanceof BrainError && err.code === 'CONFLICT'
    )

    // Gate fail -> re-claim -> submit for review -> complete unblocks downstream 'worker-ui' and 'parallel-conflict'.
    const failed = await brain.markTaskGateFailed('contracts', 'tsc failed: missing export')
    assert.equal(failed.status, 'gate_failed')
    await brain.claimTask('contracts', { worker: 'gemini-a' })
    await brain.submitTaskForReview('contracts', 'Exports fixed; tsc clean')
    await brain.completeTask('contracts', 'Merged into main')

    const summary = await brain.getSummary()
    assert.equal(summary.taskCount, 5)
    assert.ok(summary.readyTaskCount >= 3)
    assert.equal(brain.getTask('worker-ui')?.status, 'ready')
    brain.close()

    // Reload from disk and verify full DAG state survived.
    const brain2 = new ElixirBrain({ workspaceRoot: root })
    await brain2.open()
    assert.equal(brain2.getTask('contracts')?.status, 'done')
    assert.equal(brain2.getTask('contracts')?.handoverSummary, 'Merged into main')
    assert.equal(brain2.getTask('worker-ui')?.status, 'ready')
    assert.ok(brain2.getReadyTasks().some((t) => t.id === 'parallel-conflict'))
    brain2.close()
  })
})
