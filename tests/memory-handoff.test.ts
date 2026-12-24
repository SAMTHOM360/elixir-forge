import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { JsonFileMemoryStore } from '../src/core/memory-store'
import { buildHandoffBrief } from '../src/core/handoff-brief'

describe('JsonFileMemoryStore', () => {
  it('persists goal, checklist, decisions, normalized files, and JSONL events across instances', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'elixir-forge-mem-'))
    const storeA = new JsonFileMemoryStore()
    const storeB = new JsonFileMemoryStore()

    try {
      const initial = await storeA.loadState(root)
      assert.equal(initial.goal, '')
      assert.equal(initial.checklist.length, 0)

      await storeA.updateMeta(root, {
        goal: 'Finish Phase 3 cross-AI handoff',
        nextStep: 'Wire HandoffModal UI',
        activeError: 'Claude free limit hit',
        lastSource: 'Claude #1'
      })

      await storeA.addChecklistItem(root, 'Build MemoryStore')
      const withSecond = await storeA.addChecklistItem(root, 'Build HandoffModal')
      await storeA.toggleChecklistItem(root, withSecond.checklist[0].id)
      await storeA.addDecision(root, 'Use atomic JSON + JSONL per ADR-003', 'Claude #1')
      await storeA.recordFiles(root, 'touched', ['src\\core\\memory-store.ts', 'src/core/memory-store.ts', '../escape.ts'], 'Claude #1')
      await storeA.appendEvent(root, { kind: 'stage', summary: 'Staged memory-store.ts', files: ['src/core/memory-store.ts'], source: 'Claude #1' })
      await storeA.appendEvent(root, { kind: 'limit_hit', summary: 'Reached message limit on Claude #1', source: 'Claude #1' })

      const loaded = await storeB.loadState(root)
      assert.equal(loaded.goal, 'Finish Phase 3 cross-AI handoff')
      assert.equal(loaded.nextStep, 'Wire HandoffModal UI')
      assert.equal(loaded.activeError, 'Claude free limit hit')
      assert.equal(loaded.checklist.length, 2)
      assert.equal(loaded.checklist[0].done, true)
      assert.equal(loaded.checklist[1].done, false)
      assert.equal(loaded.decisions.length, 1)
      // Windows separator normalized, duplicate deduped, traversal dropped
      assert.deepEqual(loaded.touchedFiles, ['src/core/memory-store.ts'])

      const events = await storeB.listEvents(root, 10)
      assert.equal(events.length, 3) // decision + stage + limit_hit
      assert.equal(events[0].kind, 'limit_hit')
      assert.equal(events[1].kind, 'stage')
      assert.equal(events[2].kind, 'decision')

      const reset = await storeB.resetTask(root)
      assert.equal(reset.goal, '')
      assert.equal(reset.checklist.length, 0)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('buildHandoffBrief', () => {
  it('produces compact brief under default token budget and prioritizes core fields', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'elixir-forge-brief-'))
    const store = new JsonFileMemoryStore()
    try {
      await store.updateMeta(root, {
        goal: 'Ship reliable handoff switching across free AI tabs',
        nextStep: 'Inspect Monaco diff conflict banner',
        activeError: 'TypeError in conflict handler line 42',
        lastSource: 'Claude #1'
      })
      for (let i = 0; i < 20; i += 1) {
        await store.addChecklistItem(root, `Checklist step number ${i + 1} with extra detail to test budget trimming`)
        await store.addDecision(root, `Architecture decision #${i + 1} kept intentionally verbose for trimming test`, 'Claude #1')
        await store.appendEvent(root, { kind: 'note', summary: `Activity event log line #${i + 1} with filler text to push size up` })
      }
      await store.recordFiles(root, 'touched', Array.from({ length: 20 }, (_, i) => `src/module-${i}.ts`))

      const state = await store.loadState(root)
      const events = await store.listEvents(root, 20)
      const brief = buildHandoffBrief(state, events, {
        workspaceName: 'elixir-forge',
        fromSource: 'Claude #1',
        toTarget: 'AI Studio (CDP)',
        pendingPaths: ['src/core/staging-queue.ts'],
        maxTokens: 750
      })

      assert.equal(brief.tokenEstimate <= 750, true)
      assert.equal(brief.truncated, true)
      assert.equal(brief.markdown.includes('Ship reliable handoff switching'), true)
      assert.equal(brief.markdown.includes('Inspect Monaco diff conflict banner'), true)
      assert.equal(brief.markdown.includes('TypeError in conflict handler line 42'), true)
      assert.equal(brief.markdown.includes('Claude #1 -> AI Studio (CDP)'), true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
