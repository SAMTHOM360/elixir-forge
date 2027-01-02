import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { BrainError, ElixirBrain } from '../src/index.js'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('ContextCompiler cache-prefix stability & token budgeting', () => {
  it('keeps [Immutable Cache Prefix] byte-identical across volatile fact, stale-file, task, and turn mutations', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'eb-compile-stable-'))
    tempDirs.push(root)

    await mkdir(path.join(root, 'src'), { recursive: true })
    await mkdir(path.join(root, 'docs'), { recursive: true })
    await writeFile(
      path.join(root, 'src', 'core.ts'),
      'export interface EngineConfig { mode: string }\nexport function bootEngine(c: EngineConfig): string { return c.mode }\n',
      'utf8'
    )
    await writeFile(path.join(root, 'docs', 'contract.md'), '# Contract\nZero stdout pollution.\n', 'utf8')
    await writeFile(path.join(root, 'docs', 'notes.txt'), 'Initial notes v1\n', 'utf8')

    const brain = new ElixirBrain({ workspaceRoot: root })
    await brain.open()

    await brain.markFileRead('docs/notes.txt')
    const f1 = await brain.recordFact({
      kind: 'decision',
      text: 'Use Redux initially',
      reason: 'Baseline',
      confidence: 'assumed',
      sourceModel: 'gemini-3.0-pro'
    })
    await brain.createTask({
      id: 't1',
      title: 'Step 1 foundation',
      ownedFiles: ['src/core.ts']
    })
    await brain.createTask({
      id: 't2',
      title: 'Step 2 UI',
      deps: ['t1'],
      ownedFiles: ['src/ui.ts']
    })
    await brain.recordEvent({
      kind: 'user',
      sourceEngine: { vendor: 'anthropic', model: 'claude-sonnet-4.5' },
      payload: { text: 'Begin Step 1' }
    })

    const compileOpts = {
      targetEngine: { vendor: 'anthropic', model: 'claude-sonnet-4.5' },
      systemContract: 'Strict pure-TS + WASM architectural contract.',
      frozenContractFiles: ['docs/contract.md'],
      totalTokenBudget: 4000,
      prefixTokenBudget: 2000
    }

    const ctx1 = await brain.compileContext(compileOpts)
    assert.ok(ctx1.prefix.text.startsWith('[Immutable Cache Prefix]'))
    assert.ok(ctx1.prefix.text.includes('Zero stdout pollution.'))
    assert.ok(ctx1.prefix.text.includes('bootEngine'))
    assert.ok(ctx1.tail.text.startsWith('[Volatile Tail]'))
    assert.equal(ctx1.selectedTask?.id, 't1')
    assert.equal(ctx1.tail.staleAlertCount, 0)

    // Mutate ONLY volatile state: supersede fact, make tracked file stale, complete t1 -> t2 ready, add turns.
    await brain.supersedeFact(f1.id, {
      kind: 'decision',
      text: 'Use Zustand instead of Redux',
      reason: 'Lower overhead',
      confidence: 'verified',
      sourceModel: 'claude-sonnet-4.5'
    })
    await writeFile(path.join(root, 'docs', 'notes.txt'), 'Edited externally v2\n', 'utf8')
    await brain.claimTask('t1', { worker: 'claude-a' })
    await brain.completeTask('t1', 'Foundation complete')
    await brain.recordEvent({
      kind: 'assistant',
      sourceEngine: { vendor: 'anthropic', model: 'claude-sonnet-4.5' },
      payload: { text: 'Completed Step 1 and ready for Step 2.' }
    })

    const ctx2 = await brain.compileContext(compileOpts)
    // Cache prefix MUST be 100% byte-for-byte identical!
    assert.equal(ctx2.prefix.sha256, ctx1.prefix.sha256)
    assert.equal(ctx2.prefix.text, ctx1.prefix.text)

    // Volatile tail MUST reflect every new runtime signal.
    assert.notEqual(ctx2.tail.sha256, ctx1.tail.sha256)
    assert.equal(ctx2.tail.staleAlertCount, 1)
    assert.ok(ctx2.tail.text.includes('[STALE ON DISK] docs/notes.txt'))
    assert.equal(ctx2.selectedTask?.id, 't2')
    assert.ok(ctx2.tail.text.includes('Use Zustand instead of Redux'))
    assert.equal(ctx2.tail.text.includes('Use Redux initially'), false)
    assert.ok(ctx2.tail.text.includes('Completed Step 1 and ready for Step 2.'))

    brain.close()
  })

  it('enforces strict token budgets by dropping oldest turns first while keeping stale alerts and newest turns', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'eb-compile-budget-'))
    tempDirs.push(root)
    await writeFile(path.join(root, 'tracked.txt'), 'v1\n', 'utf8')

    const brain = new ElixirBrain({ workspaceRoot: root })
    await brain.open()
    await brain.markFileRead('tracked.txt')
    await writeFile(path.join(root, 'tracked.txt'), 'v2-modified\n', 'utf8')

    for (let i = 1; i <= 8; i += 1) {
      await brain.recordEvent({
        kind: i % 2 === 1 ? 'user' : 'assistant',
        sourceEngine: { vendor: 'openai', model: 'gpt-4.1' },
        payload: {
          text: `Turn number ${i}: deterministic context budgeting payload segment ${'x'.repeat(80)}`
        }
      })
    }

    const ctx = await brain.compileContext({
      targetEngine: { vendor: 'openai', model: 'gpt-4.1' },
      includeRepoMap: false,
      totalTokenBudget: 340,
      prefixTokenBudget: 90
    })

    assert.ok(ctx.prefix.estimatedTokens <= 90)
    assert.ok(ctx.totalEstimatedTokens <= 340)
    assert.ok(ctx.tail.droppedTurnCount > 0)
    assert.ok(ctx.turns.length >= 1)
    // Most recent turn survives while oldest turn is evicted.
    assert.equal(ctx.turns[ctx.turns.length - 1]?.seq, 9)
    assert.equal(ctx.turns.some((t) => t.seq === 2), false)
    assert.ok(ctx.tail.text.includes('[STALE ON DISK] tracked.txt'))

    brain.close()
  })

  it('enforces FolderJail on frozenContractFiles, rejects missing taskId, and respects AbortSignal', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'eb-compile-sec-'))
    tempDirs.push(root)
    await writeFile(path.join(root, '.env'), 'API_KEY=secret\n', 'utf8')

    const brain = new ElixirBrain({ workspaceRoot: root })
    await brain.open()

    await assert.rejects(
      () =>
        brain.compileContext({
          targetEngine: { vendor: 'google', model: 'gemini-3.0-pro' },
          frozenContractFiles: ['../outside.txt'],
          includeRepoMap: false
        }),
      (err: unknown) => err instanceof BrainError && err.code === 'JAIL_VIOLATION'
    )

    await assert.rejects(
      () =>
        brain.compileContext({
          targetEngine: { vendor: 'google', model: 'gemini-3.0-pro' },
          frozenContractFiles: ['.env'],
          includeRepoMap: false
        }),
      (err: unknown) => err instanceof BrainError && err.code === 'JAIL_VIOLATION'
    )

    await assert.rejects(
      () =>
        brain.compileContext({
          targetEngine: { vendor: 'google', model: 'gemini-3.0-pro' },
          taskId: 'missing-task',
          includeRepoMap: false
        }),
      (err: unknown) => err instanceof BrainError && err.code === 'NOT_FOUND'
    )

    const ac = new AbortController()
    ac.abort(new Error('cancelled'))
    await assert.rejects(
      () =>
        brain.compileContext({
          targetEngine: { vendor: 'google', model: 'gemini-3.0-pro' },
          includeRepoMap: false,
          signal: ac.signal
        }),
      (err: unknown) => err instanceof BrainError && err.code === 'ABORTED'
    )

    brain.close()
  })
})
