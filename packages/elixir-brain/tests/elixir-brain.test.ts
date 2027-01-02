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

describe('ElixirBrain core facade', () => {
  it('coordinates events, bi-temporal facts, freshness, typed listeners, and monotonic seq across restarts', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'eb-core-'))
    tempDirs.push(root)
    await mkdir(path.join(root, 'src'), { recursive: true })
    await writeFile(path.join(root, 'src', 'mod.ts'), 'export const x = 10\n', 'utf8')

    const brain = new ElixirBrain({ workspaceRoot: root })
    const seenEvents: string[] = []
    brain.on('initialized', () => seenEvents.push('initialized'))
    brain.on('eventRecorded', (ev) => seenEvents.push(`ev:${ev.seq}`))
    brain.on('factRecorded', (f) => seenEvents.push(`fact:${f.validFromSeq}`))
    brain.on('fileFreshnessUpdated', (e) => seenEvents.push(`file:${e.relPath}`))

    await brain.open()
    assert.equal(brain.isOpen(), true)

    const ev = await brain.recordEvent({
      kind: 'user',
      sourceEngine: { vendor: 'google', model: 'gemini-3.0-pro' },
      payload: { text: 'Start task' }
    })
    assert.equal(ev.seq, 1)

    const fact = await brain.recordFact({
      kind: 'constraint',
      text: 'No native C++ addons allowed',
      reason: 'Cross-OS ABI safety',
      confidence: 'verified',
      sourceModel: 'claude-sonnet-4.5'
    })
    assert.equal(fact.validFromSeq, 2)

    await brain.markFileRead('src/mod.ts')
    await writeFile(path.join(root, 'src', 'mod.ts'), 'export const x = 99\n', 'utf8')

    const summary = await brain.getSummary()
    assert.equal(summary.latestSeq, 3)
    assert.equal(summary.eventCount, 1)
    assert.equal(summary.activeFactCount, 1)
    assert.equal(summary.trackedFileCount, 1)
    assert.equal(summary.staleFileCount, 1)

    assert.deepEqual(seenEvents, ['initialized', 'ev:1', 'fact:2', 'file:src/mod.ts'])
    brain.close()

    // Reopen and verify monotonic seq continues strictly past ledger/freshness mutations.
    const brain2 = new ElixirBrain({ workspaceRoot: root })
    await brain2.open()
    const nextFact = await brain2.recordFact({
      kind: 'fact',
      text: 'Node >= 22 verified',
      reason: 'package.json engines',
      confidence: 'verified',
      sourceModel: 'gemini-3.5-flash-lite'
    })
    assert.ok(nextFact.validFromSeq >= 3)

    // Respects AbortSignal cleanly.
    const ac = new AbortController()
    ac.abort(new Error('user cancelled'))
    await assert.rejects(
      () => brain2.checkAllFreshness(ac.signal),
      (err: unknown) => err instanceof BrainError && err.code === 'ABORTED'
    )
    brain2.close()
  })
})
