import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { BiTemporalLedger, BrainError } from '../src/index.js'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('BiTemporalLedger anti-contradiction memory', () => {
  it('tracks validFromSeq, supersede chains, point-in-time views, and conflict candidates', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'eb-ledger-'))
    tempDirs.push(dir)
    const ledger = new BiTemporalLedger(dir)
    await ledger.load()

    const f1 = await ledger.recordFact(
      {
        kind: 'decision',
        text: 'Use Redux for state management',
        reason: 'Initial team preference',
        confidence: 'assumed',
        sourceModel: 'gemini-3.0-pro',
        tags: ['state', 'frontend']
      },
      1
    )

    // Deterministic conflict scan warns before adding a contradicting decision.
    const conflicts = ledger.findPotentialConflicts('Switch state management from Redux to Zustand', [
      'state'
    ])
    assert.equal(conflicts.length, 1)
    assert.equal(conflicts[0]?.fact.id, f1.id)

    const { oldFact, newFact } = await ledger.supersede(
      f1.id,
      {
        kind: 'decision',
        text: 'Use Zustand for state management',
        reason: 'Smaller bundle and zero boilerplate',
        confidence: 'verified',
        sourceModel: 'claude-sonnet-4.5'
      },
      5
    )
    assert.equal(oldFact.invalidatedAtSeq, 5)
    assert.equal(oldFact.supersededBy, newFact.id)

    // Double-superseding an already invalidated fact throws CONFLICT.
    await assert.rejects(
      () =>
        ledger.supersede(
          f1.id,
          { kind: 'decision', text: 'Use MobX', reason: 'Test', sourceModel: 'gpt-5' },
          6
        ),
      (err: unknown) => err instanceof BrainError && err.code === 'CONFLICT'
    )

    // Reload from disk and verify active + point-in-time + lineage history.
    const reloaded = new BiTemporalLedger(dir)
    await reloaded.load()

    const activeNow = reloaded.getActiveFacts()
    assert.equal(activeNow.length, 1)
    assert.equal(activeNow[0]?.id, newFact.id)

    const activeAtSeq2 = reloaded.getActiveFacts({ asOfSeq: 2 })
    assert.equal(activeAtSeq2.length, 1)
    assert.equal(activeAtSeq2[0]?.id, f1.id)

    const history = reloaded.getFactHistory(newFact.id)
    assert.equal(history.length, 2)
    assert.equal(history[0]?.id, f1.id)
    assert.equal(history[1]?.id, newFact.id)

    const f3 = await reloaded.recordFact(
      {
        kind: 'assumption',
        text: 'Assume Redis is running on localhost',
        reason: 'Local dev note',
        sourceModel: 'deepseek-r1'
      },
      8
    )
    const invalidated = await reloaded.invalidate(f3.id, 'No Redis needed', 9)
    assert.equal(invalidated.invalidatedAtSeq, 9)
    assert.equal(reloaded.getActiveFacts().length, 1)
  })
})
