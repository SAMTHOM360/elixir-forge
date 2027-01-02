import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { access, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ElixirBrain } from 'elixir-brain'
import { resolveWasmOptionsFromEnv } from '../src/core/brain-wasm-paths'
import {
  LEGACY_EVENTS_FILE,
  LEGACY_MEMORY_REL_DIR,
  LEGACY_STATE_FILE,
  MIGRATION_MARKER_FILE,
  migrateLegacyMemoryToBrain
} from '../src/core/brain-migration'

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

describe('migrateLegacyMemoryToBrain', () => {
  it('returns no_legacy_data without creating a marker when legacy memory folder is absent', async () => {
    const wsRoot = await mkdtemp(path.join(tmpdir(), 'ef-mig-empty-'))
    const brain = makeBrain(wsRoot)
    try {
      await brain.open()
      const res = await migrateLegacyMemoryToBrain(brain)
      assert.equal(res.migrated, false)
      assert.equal(res.reason, 'no_legacy_data')
      await assert.rejects(() => access(path.join(brain.brainDir, MIGRATION_MARKER_FILE)))
    } finally {
      brain.close()
      await rm(wsRoot, { recursive: true, force: true })
    }
  })

  it('migrates legacy state.json and events.jsonl once, preserves order, filters escapes, and skips corrupt lines', async () => {
    const wsRoot = await mkdtemp(path.join(tmpdir(), 'ef-mig-full-'))
    const legacyDir = path.join(wsRoot, ...LEGACY_MEMORY_REL_DIR.split('/'))
    const brainA = makeBrain(wsRoot)
    const brainB = makeBrain(wsRoot)

    try {
      await mkdir(path.join(wsRoot, 'src'), { recursive: true })
      await mkdir(legacyDir, { recursive: true })
      await writeFile(path.join(wsRoot, 'src', 'app.ts'), 'export const app = 1\n', 'utf8')
      await writeFile(path.join(wsRoot, 'src', 'readme.md'), '# hello\n', 'utf8')

      await writeFile(
        path.join(legacyDir, LEGACY_STATE_FILE),
        JSON.stringify(
          {
            schemaVersion: 1,
            goal: 'Migrate legacy memory to ElixirBrain',
            nextStep: 'Wire Brain IPC channels',
            activeError: 'Claude rate limit hit',
            lastSource: 'Claude #1',
            checklist: [
              { id: 'c1', text: 'Embed packages/elixir-brain', done: true },
              { id: 'c2', text: 'Build BrainManager', done: false }
            ],
            // Stored newest-first (unshift) in legacy JsonFileMemoryStore.
            decisions: [
              { id: 'd2', text: 'Second newest decision', source: 'AI Studio' },
              { id: 'd1', text: 'First oldest decision', source: 'Claude #1' }
            ],
            touchedFiles: ['src\\app.ts', '../outside.ts', 'src/deleted.ts'],
            recentFiles: ['src/readme.md', 'src/app.ts']
          },
          null,
          2
        ),
        'utf8'
      )

      const eventLines = [
        JSON.stringify({
          id: 'e1',
          kind: 'accept',
          summary: 'Applied src/app.ts',
          files: ['src\\app.ts', '../bad.ts'],
          source: 'Claude #1',
          createdAt: '2027-01-01T10:00:00.000Z'
        }),
        '{corrupt trailing json',
        JSON.stringify({
          id: 'e2',
          kind: 'limit_hit',
          summary: 'Rate limit reached',
          source: 'Claude #1',
          createdAt: '2027-01-01T10:05:00.000Z'
        })
      ]
      await writeFile(path.join(legacyDir, LEGACY_EVENTS_FILE), `${eventLines.join('\n')}\n`, 'utf8')

      await brainA.open()
      const first = await migrateLegacyMemoryToBrain(brainA)
      assert.equal(first.migrated, true)
      assert.equal(first.reason, 'completed')
      assert.equal(first.tasksCreated, 4) // goal + nextStep + 2 checklist items
      assert.equal(first.factsCreated, 3) // activeError + 2 decisions
      assert.equal(first.filesIndexed, 2) // src/app.ts + src/readme.md
      assert.equal(first.eventsImported, 2)
      assert.equal(first.corruptLegacyLines, 1)

      assert.equal(brainA.getTask('legacy-goal')?.title, 'Migrate legacy memory to ElixirBrain')
      assert.equal(brainA.getTask('legacy-next-step')?.title, 'Wire Brain IPC channels')
      assert.equal(brainA.getTask('legacy-chk-1')?.status, 'done')
      assert.equal(brainA.getTask('legacy-chk-2')?.status, 'ready')

      const activeDecisions = brainA.getActiveFacts({ kind: 'decision' })
      assert.equal(activeDecisions.length, 2)
      assert.equal(activeDecisions[0].text, 'First oldest decision')
      assert.equal(activeDecisions[1].text, 'Second newest decision')
      assert.ok(activeDecisions[0].validFromSeq < activeDecisions[1].validFromSeq)

      const errorFacts = brainA.getActiveFacts({ tag: 'active-error' })
      assert.equal(errorFacts.length, 1)
      assert.match(errorFacts[0].text, /Claude rate limit hit/)

      const freshnessApp = await brainA.checkFileFreshness('src/app.ts')
      assert.equal(freshnessApp.status, 'fresh')
      assert.ok(freshnessApp.symbolSha256)
      assert.equal((await brainA.checkFileFreshness('src/readme.md')).status, 'fresh')

      const events = brainA.getRecentEvents(10)
      assert.equal(events.length, 2)
      assert.equal(events[0].kind, 'file_change')
      assert.deepEqual(events[0].payload.files, ['src/app.ts'])
      assert.equal(events[1].kind, 'compaction')
      assert.equal(events[1].payload.legacyKind, 'limit_hit')

      // Second call is a strict no-op (marker exists).
      const second = await migrateLegacyMemoryToBrain(brainA)
      assert.equal(second.migrated, false)
      assert.equal(second.reason, 'already_migrated')

      // Restart preserves seq ahead of migrated ledger/freshness/events.
      const seqBefore = (await brainA.getSummary()).latestSeq
      brainA.close()
      await brainB.open()
      const afterSummary = await brainB.getSummary()
      assert.equal(afterSummary.latestSeq, seqBefore)
      const third = await migrateLegacyMemoryToBrain(brainB)
      assert.equal(third.migrated, false)
      assert.equal(third.reason, 'already_migrated')
    } finally {
      brainA.close()
      brainB.close()
      await rm(wsRoot, { recursive: true, force: true })
    }
  })

  it('refuses to clobber a non-empty .elixir-brain store and handles corrupt state.json gracefully', async () => {
    const wsRootA = await mkdtemp(path.join(tmpdir(), 'ef-mig-nonempty-'))
    const wsRootB = await mkdtemp(path.join(tmpdir(), 'ef-mig-corrupt-'))
    const brainA = makeBrain(wsRootA)
    const brainB = makeBrain(wsRootB)

    try {
      await mkdir(path.join(wsRootA, ...LEGACY_MEMORY_REL_DIR.split('/')), { recursive: true })
      await writeFile(
        path.join(wsRootA, ...LEGACY_MEMORY_REL_DIR.split('/'), LEGACY_STATE_FILE),
        JSON.stringify({ goal: 'Old goal' }),
        'utf8'
      )
      await brainA.open()
      await brainA.createTask({ id: 'existing', title: 'New brain task' })
      const resA = await migrateLegacyMemoryToBrain(brainA)
      assert.equal(resA.migrated, false)
      assert.equal(resA.reason, 'brain_not_empty')
      assert.equal(brainA.getTask('legacy-goal'), undefined)

      const legacyDirB = path.join(wsRootB, ...LEGACY_MEMORY_REL_DIR.split('/'))
      await mkdir(legacyDirB, { recursive: true })
      await writeFile(path.join(legacyDirB, LEGACY_STATE_FILE), '{broken-json', 'utf8')
      await writeFile(
        path.join(legacyDirB, LEGACY_EVENTS_FILE),
        `${JSON.stringify({ id: 'e9', kind: 'note', summary: 'Kept event' })}\n`,
        'utf8'
      )
      await brainB.open()
      const resB = await migrateLegacyMemoryToBrain(brainB)
      assert.equal(resB.migrated, true)
      assert.equal(resB.eventsImported, 1)
      assert.equal(resB.corruptLegacyLines, 1)
    } finally {
      brainA.close()
      brainB.close()
      await rm(wsRootA, { recursive: true, force: true })
      await rm(wsRootB, { recursive: true, force: true })
    }
  })
})
