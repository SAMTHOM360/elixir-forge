import { access, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  atomicWriteJson,
  type ElixirBrain,
  type UnifiedEventKind
} from 'elixir-brain'
import { assertInsideJail, normalizeRelPath } from './workspace-jail'

export const LEGACY_MEMORY_REL_DIR = '.elixir-forge/memory'
export const LEGACY_STATE_FILE = 'state.json'
export const LEGACY_EVENTS_FILE = 'events.jsonl'
export const MIGRATION_MARKER_FILE = '.migrated-from-forge-v1'

interface LegacyChecklistItem {
  id?: unknown
  text?: unknown
  done?: unknown
  updatedAt?: unknown
}

interface LegacyDecisionEntry {
  id?: unknown
  text?: unknown
  source?: unknown
  createdAt?: unknown
}

interface LegacyTaskState {
  goal?: unknown
  nextStep?: unknown
  activeError?: unknown
  lastSource?: unknown
  checklist?: unknown
  decisions?: unknown
  recentFiles?: unknown
  touchedFiles?: unknown
}

interface LegacyMemoryEvent {
  id?: unknown
  kind?: unknown
  summary?: unknown
  files?: unknown
  source?: unknown
  createdAt?: unknown
}

export interface BrainMigrationResult {
  migrated: boolean
  reason: 'completed' | 'already_migrated' | 'no_legacy_data' | 'brain_not_empty'
  markerPath: string
  tasksCreated: number
  factsCreated: number
  filesIndexed: number
  eventsImported: number
  corruptLegacyLines: number
}

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath)
    return true
  } catch {
    return false
  }
}

function mapLegacyEventKind(rawKind: string): UnifiedEventKind {
  switch (rawKind) {
    case 'accept':
    case 'rollback':
      return 'file_change'
    case 'decision':
      return 'decision'
    case 'read':
    case 'search':
      return 'tool_result'
    default:
      return 'compaction'
  }
}

function normalizeLegacyFiles(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    let clean: string
    try {
      clean = normalizeRelPath(item)
    } catch {
      continue
    }
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
  }
  return out
}

function parseValidIso(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined
  const parsed = Date.parse(raw)
  if (!Number.isFinite(parsed)) return undefined
  return new Date(parsed).toISOString()
}

/**
 * Runs a one-time, idempotent migration from legacy `.elixir-forge/memory/{state.json,events.jsonl}`
 * into an already-open `ElixirBrain` (`.elixir-brain/`). Legacy files remain untouched as archive.
 */
export async function migrateLegacyMemoryToBrain(
  brain: ElixirBrain,
  options?: { signal?: AbortSignal }
): Promise<BrainMigrationResult> {
  const signal = options?.signal
  const markerPath = path.join(brain.brainDir, MIGRATION_MARKER_FILE)

  if (await fileExists(markerPath)) {
    return {
      migrated: false,
      reason: 'already_migrated',
      markerPath,
      tasksCreated: 0,
      factsCreated: 0,
      filesIndexed: 0,
      eventsImported: 0,
      corruptLegacyLines: 0
    }
  }

  const legacyDirJailed = await assertInsideJail(brain.workspaceRoot, LEGACY_MEMORY_REL_DIR)
  const statePath = path.join(legacyDirJailed.absPath, LEGACY_STATE_FILE)
  const eventsPath = path.join(legacyDirJailed.absPath, LEGACY_EVENTS_FILE)
  const [hasState, hasEvents] = await Promise.all([fileExists(statePath), fileExists(eventsPath)])

  if (!hasState && !hasEvents) {
    return {
      migrated: false,
      reason: 'no_legacy_data',
      markerPath,
      tasksCreated: 0,
      factsCreated: 0,
      filesIndexed: 0,
      eventsImported: 0,
      corruptLegacyLines: 0
    }
  }

  const existing = await brain.getSummary(signal)
  if (
    existing.eventCount > 0 ||
    existing.totalFactCount > 0 ||
    existing.taskCount > 0 ||
    existing.trackedFileCount > 0
  ) {
    return {
      migrated: false,
      reason: 'brain_not_empty',
      markerPath,
      tasksCreated: 0,
      factsCreated: 0,
      filesIndexed: 0,
      eventsImported: 0,
      corruptLegacyLines: 0
    }
  }

  let state: LegacyTaskState = {}
  let corruptLegacyLines = 0
  if (hasState) {
    try {
      const raw = await readFile(statePath, 'utf8')
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        state = parsed as LegacyTaskState
      } else {
        corruptLegacyLines += 1
      }
    } catch {
      corruptLegacyLines += 1
    }
  }

  const goal = typeof state.goal === 'string' ? state.goal.trim() : ''
  const nextStep = typeof state.nextStep === 'string' ? state.nextStep.trim() : ''
  const activeError = typeof state.activeError === 'string' ? state.activeError.trim() : ''
  const lastSource = typeof state.lastSource === 'string' ? state.lastSource.trim() : ''
  const defaultSourceModel = lastSource || 'legacy-forge'

  let tasksCreated = 0
  let factsCreated = 0
  let filesIndexed = 0
  let eventsImported = 0

  if (goal) {
    await brain.createTask({ id: 'legacy-goal', title: goal }, signal)
    tasksCreated += 1
  }
  if (nextStep && nextStep !== goal) {
    await brain.createTask({ id: 'legacy-next-step', title: nextStep }, signal)
    tasksCreated += 1
  }

  const checklist = Array.isArray(state.checklist) ? (state.checklist as LegacyChecklistItem[]) : []
  for (let i = 0; i < checklist.length; i += 1) {
    const item = checklist[i]
    const text = typeof item?.text === 'string' ? item.text.trim() : ''
    if (!text) continue
    const task = await brain.createTask(
      {
        id: `legacy-chk-${i + 1}`,
        title: text
      },
      signal
    )
    tasksCreated += 1
    if (item?.done) {
      await brain.completeTask(task.id, 'Migrated completed checklist item from legacy state.json', signal)
    }
  }

  if (activeError) {
    await brain.recordFact(
      {
        kind: 'fact',
        text: `Active error: ${activeError}`,
        reason: 'Migrated from legacy .elixir-forge/memory/state.json',
        confidence: 'verified',
        sourceModel: defaultSourceModel,
        tags: ['legacy-migration', 'active-error']
      },
      signal
    )
    factsCreated += 1
  }

  // Legacy decisions are stored newest-first (unshift), so iterate in reverse for chronological validFromSeq.
  const decisions = Array.isArray(state.decisions) ? (state.decisions as LegacyDecisionEntry[]) : []
  for (let i = decisions.length - 1; i >= 0; i -= 1) {
    const dec = decisions[i]
    const text = typeof dec?.text === 'string' ? dec.text.trim() : ''
    if (!text) continue
    const sourceModel =
      typeof dec?.source === 'string' && dec.source.trim()
        ? dec.source.trim()
        : defaultSourceModel
    await brain.recordFact(
      {
        kind: 'decision',
        text,
        reason: 'Migrated from legacy .elixir-forge/memory/state.json',
        confidence: 'assumed',
        sourceModel,
        tags: ['legacy-migration']
      },
      signal
    )
    factsCreated += 1
  }

  const touchedFiles = normalizeLegacyFiles(state.touchedFiles)
  const recentFiles = normalizeLegacyFiles(state.recentFiles)
  const touchedSet = new Set(touchedFiles)
  const allFiles = Array.from(new Set([...touchedFiles, ...recentFiles]))

  for (const relPath of allFiles) {
    try {
      const jailed = await assertInsideJail(brain.workspaceRoot, relPath)
      const info = await stat(jailed.absPath).catch(() => null)
      if (!info?.isFile()) continue
      if (touchedSet.has(relPath)) {
        await brain.markFileEdited(relPath, 'ai', { includeSymbolHash: true, signal })
      } else {
        await brain.markFileRead(relPath, { includeSymbolHash: true, signal })
      }
      filesIndexed += 1
    } catch {
      // Skip missing, symlink-escaped, or unreadable legacy file references safely.
    }
  }

  if (hasEvents) {
    const rawEvents = await readFile(eventsPath, 'utf8')
    const lines = rawEvents.split(/\r?\n/)
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed) continue
      let parsed: LegacyMemoryEvent
      try {
        const obj = JSON.parse(trimmed) as unknown
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
          corruptLegacyLines += 1
          continue
        }
        parsed = obj as LegacyMemoryEvent
      } catch {
        corruptLegacyLines += 1
        continue
      }
      const kindStr = typeof parsed.kind === 'string' ? parsed.kind.trim() : ''
      const summary = typeof parsed.summary === 'string' ? parsed.summary : ''
      if (!kindStr) {
        corruptLegacyLines += 1
        continue
      }
      const safeFiles = normalizeLegacyFiles(parsed.files)
      const sourceModel =
        typeof parsed.source === 'string' && parsed.source.trim()
          ? parsed.source.trim()
          : defaultSourceModel
      const ts = parseValidIso(parsed.createdAt)
      await brain.recordEvent(
        {
          kind: mapLegacyEventKind(kindStr),
          sourceEngine: {
            vendor: 'legacy-forge',
            model: sourceModel
          },
          payload: {
            migratedFrom: 'elixir-forge-memory-v1',
            legacyKind: kindStr,
            ...(typeof parsed.id === 'string' ? { legacyId: parsed.id } : {}),
            summary,
            ...(safeFiles.length > 0 ? { files: safeFiles } : {})
          },
          ...(ts ? { ts } : {})
        },
        signal
      )
      eventsImported += 1
    }
  }

  await atomicWriteJson(
    markerPath,
    {
      version: 1,
      migratedAt: new Date().toISOString(),
      tasksCreated,
      factsCreated,
      filesIndexed,
      eventsImported,
      corruptLegacyLines
    },
    signal
  )

  return {
    migrated: true,
    reason: 'completed',
    markerPath,
    tasksCreated,
    factsCreated,
    filesIndexed,
    eventsImported,
    corruptLegacyLines
  }
}
