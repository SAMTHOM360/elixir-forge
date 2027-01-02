import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { access, mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ElixirBrain } from 'elixir-brain'
import { resolveWasmOptionsFromEnv } from '../src/core/brain-wasm-paths'
import { buildHandoffBrief } from '../src/core/handoff-brief'
import { BrainMemoryStore } from '../src/core/memory-store'

function makeBrain(wsRoot: string): ElixirBrain {
  return new ElixirBrain({
    workspaceRoot: wsRoot,
    wasmOptions: resolveWasmOptionsFromEnv({
      isPackaged: false,
      appPath: path.resolve(__dirname),
      resourcesPath: ''
    })
  })
}

describe('BrainMemoryStore (.elixir-brain single source of truth)', () => {
  it('persists goal, checklist, bi-temporal decisions, normalized/hashed files, and canonical events without writing legacy .elixir-forge/memory', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'elixir-forge-brain-mem-'))
    const storeA = new BrainMemoryStore()
    const storeB = new BrainMemoryStore()

    try {
      await mkdir(path.join(root, 'src', 'core'), { recursive: true })
      await writeFile(path.join(root, 'src', 'core', 'memory-store.ts'), 'export const v = 1\n', 'utf8')
      await writeFile(path.join(root, 'README.md'), '# Demo\n', 'utf8')

      const initial = await storeA.loadState(root)
      assert.equal(initial.goal, '')
      assert.equal(initial.checklist.length, 0)
      assert.equal(initial.decisions.length, 0)

      await storeA.updateMeta(root, {
        goal: 'Finish Step 1.3 Brain IPC & MemoryStore Bridge',
        nextStep: 'Run typecheck, tests, and build',
        activeError: 'Claude free limit hit',
        lastSource: 'Claude #1'
      })
      await storeA.updateMeta(root, { activeError: 'Gemini timeout on step 2' })

      await storeA.addChecklistItem(root, 'Wire brain:* IPC')
      const withSecond = await storeA.addChecklistItem(root, 'Bridge MemoryStore')
      await storeA.toggleChecklistItem(root, withSecond.checklist[0]!.id)
      await storeA.toggleChecklistItem(root, withSecond.checklist[1]!.id)
      await storeA.toggleChecklistItem(root, withSecond.checklist[1]!.id) // toggle back to false

      const withDec1 = await storeA.addDecision(root, 'Use .elixir-brain as single source of truth', 'Claude #1')
      const withDec2 = await storeA.addDecision(root, 'Retire .elixir-forge/memory writes', 'AI Studio')
      assert.equal(withDec2.decisions.length, 2)
      const removedDecId = withDec1.decisions[0]!.id
      await storeA.removeDecision(root, removedDecId)

      await storeA.recordFiles(
        root,
        'touched',
        ['src\\core\\memory-store.ts', 'src/core/memory-store.ts', '../escape.ts', 'src/nonexistent.ts'],
        'Claude #1'
      )
      await storeA.recordFiles(root, 'recent', ['README.md'], 'Claude #1')

      await storeA.appendEvent(root, {
        kind: 'stage',
        summary: 'Staged memory-store.ts',
        files: ['src/core/memory-store.ts'],
        source: 'Claude #1'
      })
      await storeA.appendEvent(root, {
        kind: 'limit_hit',
        summary: 'Reached message limit on Claude #1',
        source: 'Claude #1'
      })

      const loaded = await storeB.loadState(root)
      assert.equal(loaded.goal, 'Finish Step 1.3 Brain IPC & MemoryStore Bridge')
      assert.equal(loaded.nextStep, 'Run typecheck, tests, and build')
      assert.equal(loaded.activeError, 'Gemini timeout on step 2')
      assert.equal(loaded.checklist.length, 2)
      assert.equal(loaded.checklist[0]!.done, true)
      assert.equal(loaded.checklist[1]!.done, false)
      assert.equal(loaded.decisions.length, 1)
      assert.equal(loaded.decisions[0]!.text, 'Retire .elixir-forge/memory writes')
      // Windows separator normalized, duplicate deduped, traversal dropped
      assert.deepEqual(loaded.touchedFiles, ['src/core/memory-store.ts', 'src/nonexistent.ts'])
      assert.deepEqual(loaded.recentFiles, ['README.md'])

      const events = await storeB.listEvents(root, 10)
      assert.equal(events.length, 4) // 2 decisions + stage + limit_hit
      assert.equal(events[0]!.kind, 'limit_hit')
      assert.equal(events[1]!.kind, 'stage')
      assert.equal(events[2]!.kind, 'decision')
      assert.equal(events[3]!.kind, 'decision')

      // Legacy directory must NEVER be created
      await assert.rejects(() => access(path.join(root, '.elixir-forge', 'memory')))

      // Inspect underlying .elixir-brain/ directly to confirm single source of truth
      const brain = makeBrain(root)
      try {
        await brain.open()
        const summary = await brain.getSummary()
        assert.equal(summary.activeFactCount, 2) // 1 active decision + 1 active-error
        assert.equal(summary.eventCount, 4)
        assert.equal(summary.trackedFileCount, 2) // src/core/memory-store.ts + README.md

        const removedFact = brain.getFact(removedDecId)
        assert.ok(removedFact?.invalidatedAtSeq !== undefined)

        const errFacts = brain.getActiveFacts({ tag: 'active-error' })
        assert.equal(errFacts.length, 1)
        assert.equal(errFacts[0]!.text, 'Active error: Gemini timeout on step 2')
        assert.equal(brain.getFactHistory(errFacts[0]!.id).length, 2)

        assert.equal((await brain.checkFileFreshness('src/core/memory-store.ts')).status, 'fresh')
        await writeFile(path.join(root, 'src', 'core', 'memory-store.ts'), 'export const v = 2\n', 'utf8')
        assert.equal((await brain.checkFileFreshness('src/core/memory-store.ts')).status, 'stale')
      } finally {
        brain.close()
      }

      const reset = await storeB.resetTask(root)
      assert.equal(reset.goal, '')
      assert.equal(reset.activeError, '')
      assert.equal(reset.checklist.length, 0)
      assert.equal(reset.decisions.length, 0)
      assert.deepEqual(reset.touchedFiles, [])
      assert.deepEqual(reset.recentFiles, [])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('shares a single live ElixirBrain instance via resolveBrain, emits BrainEvents, and hydrates migrated legacy tasks', async () => {
    const root = await realpath(await mkdtemp(path.join(tmpdir(), 'elixir-forge-brain-live-')))
    const brain = makeBrain(root)
    const emittedEvents: string[] = []

    try {
      await mkdir(path.join(root, 'src'), { recursive: true })
      await writeFile(path.join(root, 'src', 'index.ts'), 'export const ready = true\n', 'utf8')

      await brain.open()
      brain.on('eventRecorded', () => emittedEvents.push('eventRecorded'))
      brain.on('factRecorded', () => emittedEvents.push('factRecorded'))
      brain.on('factInvalidated', () => emittedEvents.push('factInvalidated'))
      brain.on('fileFreshnessUpdated', () => emittedEvents.push('fileFreshnessUpdated'))

      // Simulate Step 1.2 migrated tasks/facts already living in .elixir-brain/
      await brain.createTask({ id: 'legacy-goal', title: 'Migrated Goal' })
      await brain.createTask({ id: 'legacy-next-step', title: 'Migrated Next Step' })
      const chk1 = await brain.createTask({ id: 'legacy-chk-1', title: 'Step one' })
      await brain.completeTask(chk1.id, 'done')
      await brain.createTask({ id: 'legacy-chk-2', title: 'Step two' })
      await brain.recordFact({
        kind: 'fact',
        text: 'Active error: Migrated error',
        reason: 'Migrated',
        confidence: 'verified',
        sourceModel: 'legacy-forge',
        tags: ['legacy-migration', 'active-error']
      })

      const store = new BrainMemoryStore({
        resolveBrain: (rootReal) => (rootReal === brain.workspaceRoot ? brain : null)
      })

      const hydrated = await store.loadState(root)
      assert.equal(hydrated.goal, 'Migrated Goal')
      assert.equal(hydrated.nextStep, 'Migrated Next Step')
      assert.equal(hydrated.activeError, 'Migrated error')
      assert.equal(hydrated.checklist.length, 2)
      assert.equal(hydrated.checklist[0]!.done, true)
      assert.equal(hydrated.checklist[1]!.done, false)

      await store.toggleChecklistItem(root, 'legacy-chk-2')
      await store.addDecision(root, 'Keep Brain singleton synchronized', 'Claude #2')
      await store.recordFiles(root, 'recent', ['src/index.ts'], 'Claude #2')
      await store.updateMeta(root, { activeError: '' })

      assert.equal(emittedEvents.includes('factRecorded'), true)
      assert.equal(emittedEvents.includes('eventRecorded'), true)
      assert.equal(emittedEvents.includes('fileFreshnessUpdated'), true)
      assert.equal(emittedEvents.includes('factInvalidated'), true)

      const updated = await store.loadState(root)
      assert.equal(updated.checklist[1]!.done, true)
      assert.equal(updated.activeError, '')
      assert.equal(updated.decisions.length, 1)
      assert.deepEqual(updated.recentFiles, ['src/index.ts'])
    } finally {
      brain.close()
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('buildHandoffBrief', () => {
  it('produces compact brief under default token budget and prioritizes core fields', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'elixir-forge-brief-'))
    const store = new BrainMemoryStore()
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
