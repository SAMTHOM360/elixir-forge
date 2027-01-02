import { randomBytes } from 'node:crypto'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import {
  atomicWriteJson,
  ElixirBrain,
  readJsonSafe,
  type FileEditorKind,
  type FreshnessCheckResult,
  type TemporalFact,
  type UnifiedEvent,
  type UnifiedEventKind
} from 'elixir-brain'
import { resolveWasmOptionsFromEnv } from './brain-wasm-paths'
import { assertInsideJail, normalizeRelPath } from './workspace-jail'

const FORGE_BRIDGE_STATE_FILE = 'forge-state.json'
const MAX_RECENT_FILES = 20
const MAX_TOUCHED_FILES = 30

export type MemoryEventKind =
  | 'read'
  | 'search'
  | 'stage'
  | 'accept'
  | 'reject'
  | 'rollback'
  | 'error'
  | 'decision'
  | 'handoff'
  | 'limit_hit'
  | 'note'

const MEMORY_EVENT_KINDS = new Set<MemoryEventKind>([
  'read',
  'search',
  'stage',
  'accept',
  'reject',
  'rollback',
  'error',
  'decision',
  'handoff',
  'limit_hit',
  'note'
])

export interface ChecklistItem {
  id: string
  text: string
  done: boolean
  updatedAt: string
}

export interface DecisionEntry {
  id: string
  text: string
  source?: string
  createdAt: string
}

export interface MemoryEvent {
  id: string
  kind: MemoryEventKind
  summary: string
  files?: string[]
  source?: string
  createdAt: string
}

export interface TaskState {
  schemaVersion: 1
  goal: string
  nextStep: string
  activeError: string
  lastSource: string
  checklist: ChecklistItem[]
  decisions: DecisionEntry[]
  recentFiles: string[]
  touchedFiles: string[]
  updatedAt: string
}

export interface TaskMetaPatch {
  goal?: string
  nextStep?: string
  activeError?: string
  lastSource?: string
}

export interface RecordFilesOptions {
  editor?: FileEditorKind
  includeSymbolHash?: boolean
  skipBrainFreshness?: boolean
}

export interface MemoryStore {
  loadState: (rootDir: string) => Promise<TaskState>
  saveState: (rootDir: string, state: TaskState) => Promise<TaskState>
  updateMeta: (rootDir: string, patch: TaskMetaPatch) => Promise<TaskState>
  addChecklistItem: (rootDir: string, text: string) => Promise<TaskState>
  toggleChecklistItem: (rootDir: string, id: string) => Promise<TaskState>
  removeChecklistItem: (rootDir: string, id: string) => Promise<TaskState>
  addDecision: (rootDir: string, text: string, source?: string) => Promise<TaskState>
  removeDecision: (rootDir: string, id: string) => Promise<TaskState>
  recordFiles: (
    rootDir: string,
    bucket: 'recent' | 'touched',
    relPaths: string[],
    source?: string,
    options?: RecordFilesOptions
  ) => Promise<TaskState>
  appendEvent: (
    rootDir: string,
    event: Omit<MemoryEvent, 'id' | 'createdAt'>
  ) => Promise<MemoryEvent>
  listEvents: (rootDir: string, limit?: number) => Promise<MemoryEvent[]>
  resetTask: (rootDir: string) => Promise<TaskState>
}

export interface BrainMemoryStoreOptions {
  /**
   * Optional resolver returning an already-open ElixirBrain for `rootReal`
   * (used in Electron Main to share BrainManager's active singleton & emit BRAIN_EVENTs).
   */
  resolveBrain?: (rootReal: string) => Promise<ElixirBrain | null> | ElixirBrain | null
  /** Optional factory when opening standalone ElixirBrain instances. */
  createBrain?: (rootReal: string) => ElixirBrain
}

interface PersistedForgeBridgeState {
  schemaVersion: 1
  initialized: boolean
  goal: string
  nextStep: string
  activeError: string
  lastSource: string
  checklist: ChecklistItem[]
  recentFiles: string[]
  touchedFiles: string[]
  resetAtSeq: number
  syncedSeq: number
  updatedAt: string
}

export function createEmptyTaskState(): TaskState {
  return {
    schemaVersion: 1,
    goal: '',
    nextStep: '',
    activeError: '',
    lastSource: '',
    checklist: [],
    decisions: [],
    recentFiles: [],
    touchedFiles: [],
    updatedAt: new Date().toISOString()
  }
}

function makeId(prefix: string): string {
  return `${prefix}-${randomBytes(4).toString('hex')}`
}

function normalizeFileList(existing: string[], incoming: string[], maxLen: number): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of [...incoming, ...existing]) {
    let clean: string
    try {
      clean = normalizeRelPath(raw)
    } catch {
      continue
    }
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
    if (out.length >= maxLen) break
  }
  return out
}

function sanitizeState(raw: unknown): TaskState {
  const fallback = createEmptyTaskState()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback
  const obj = raw as Partial<TaskState>

  const checklist = Array.isArray(obj.checklist)
    ? obj.checklist
        .filter((i): i is ChecklistItem =>
          Boolean(i && typeof i.id === 'string' && typeof i.text === 'string')
        )
        .map((i) => ({
          id: i.id,
          text: i.text,
          done: Boolean(i.done),
          updatedAt: typeof i.updatedAt === 'string' ? i.updatedAt : fallback.updatedAt
        }))
    : []

  const decisions = Array.isArray(obj.decisions)
    ? obj.decisions
        .filter((d): d is DecisionEntry =>
          Boolean(d && typeof d.id === 'string' && typeof d.text === 'string')
        )
        .map((d) => ({
          id: d.id,
          text: d.text,
          source: typeof d.source === 'string' ? d.source : undefined,
          createdAt: typeof d.createdAt === 'string' ? d.createdAt : fallback.updatedAt
        }))
    : []

  return {
    schemaVersion: 1,
    goal: typeof obj.goal === 'string' ? obj.goal : '',
    nextStep: typeof obj.nextStep === 'string' ? obj.nextStep : '',
    activeError: typeof obj.activeError === 'string' ? obj.activeError : '',
    lastSource: typeof obj.lastSource === 'string' ? obj.lastSource : '',
    checklist,
    decisions,
    recentFiles: Array.isArray(obj.recentFiles)
      ? normalizeFileList(
          [],
          obj.recentFiles.filter((f): f is string => typeof f === 'string'),
          MAX_RECENT_FILES
        )
      : [],
    touchedFiles: Array.isArray(obj.touchedFiles)
      ? normalizeFileList(
          [],
          obj.touchedFiles.filter((f): f is string => typeof f === 'string'),
          MAX_TOUCHED_FILES
        )
      : [],
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : fallback.updatedAt
  }
}

function mapMemoryEventKindToUnified(kind: MemoryEventKind): UnifiedEventKind {
  switch (kind) {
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

function mapUnifiedKindToMemoryEventKind(kind: UnifiedEventKind, legacyKind?: unknown): MemoryEventKind {
  if (typeof legacyKind === 'string' && MEMORY_EVENT_KINDS.has(legacyKind as MemoryEventKind)) {
    return legacyKind as MemoryEventKind
  }
  switch (kind) {
    case 'file_change':
      return 'accept'
    case 'decision':
      return 'decision'
    case 'tool_result':
      return 'read'
    default:
      return 'note'
  }
}

function factToDecisionEntry(fact: TemporalFact): DecisionEntry {
  const rawSource = fact.sourceModel?.trim()
  const source =
    rawSource && rawSource !== 'elixir-forge' && rawSource !== 'legacy-forge'
      ? rawSource
      : undefined
  return {
    id: fact.id,
    text: fact.text,
    ...(source ? { source } : {}),
    createdAt: fact.ts
  }
}

function unifiedEventToMemoryEvent(ev: UnifiedEvent): MemoryEvent {
  const payload = ev.payload ?? {}
  const id =
    typeof payload.legacyId === 'string' && payload.legacyId.trim()
      ? payload.legacyId
      : `evt-${ev.seq}`
  const kind = mapUnifiedKindToMemoryEventKind(ev.kind, payload.legacyKind)

  let summary = ''
  if (typeof payload.summary === 'string') {
    summary = payload.summary
  } else if (typeof payload.text === 'string') {
    summary = payload.text
  } else if (ev.kind === 'file_change' && Array.isArray(payload.mergedFiles)) {
    summary = `Merged ${(payload.mergedFiles as unknown[]).length} file(s)`
  } else {
    summary = ev.kind
  }

  const rawFiles = Array.isArray(payload.files)
    ? payload.files
    : Array.isArray(payload.mergedFiles)
      ? payload.mergedFiles
      : undefined
  const files = rawFiles
    ? normalizeFileList(
        [],
        rawFiles.filter((f): f is string => typeof f === 'string'),
        20
      )
    : undefined

  let source: string | undefined
  if (typeof payload.source === 'string' && payload.source.trim()) {
    source = payload.source.trim()
  } else if (
    ev.sourceEngine?.model &&
    ev.sourceEngine.model !== 'workspace' &&
    ev.sourceEngine.model !== 'legacy-forge'
  ) {
    source =
      ev.sourceEngine.vendor === 'elixir-forge' || ev.sourceEngine.vendor === 'legacy-forge'
        ? ev.sourceEngine.model
        : `${ev.sourceEngine.vendor}/${ev.sourceEngine.model}`
  }

  return {
    id,
    kind,
    summary: summary.slice(0, 400),
    ...(files && files.length > 0 ? { files } : {}),
    ...(source ? { source } : {}),
    createdAt: ev.ts
  }
}

async function isExistingWorkspaceFile(rootReal: string, relPath: string): Promise<boolean> {
  try {
    const jailed = await assertInsideJail(rootReal, relPath)
    if (!jailed.relPath) return false
    const st = await stat(jailed.absPath)
    return st.isFile()
  } catch {
    return false
  }
}

/**
 * Brain-backed MemoryStore implementation storing all state strictly inside `<root>/.elixir-brain/`
 * (CanonicalEventLog, BiTemporalLedger, FileFreshnessIndex, and `forge-state.json` UI metadata)
 * per ADR-003 with zero writes to legacy `.elixir-forge/memory/`.
 */
export class BrainMemoryStore implements MemoryStore {
  private readonly options: BrainMemoryStoreOptions
  private readonly queues = new Map<string, Promise<unknown>>()

  constructor(options: BrainMemoryStoreOptions = {}) {
    this.options = options
  }

  private runSerialized<T>(rootReal: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(rootReal) ?? Promise.resolve()
    const next = prev.then(fn, fn)
    const tracked = next.catch(() => {})
    this.queues.set(rootReal, tracked)
    return next.finally(() => {
      if (this.queues.get(rootReal) === tracked) {
        this.queues.delete(rootReal)
      }
    })
  }

  private async withBrain<T>(rootDir: string, fn: (brain: ElixirBrain) => Promise<T>): Promise<T> {
    const { rootReal } = await assertInsideJail(rootDir, '')
    return this.runSerialized(rootReal, async () => {
      const managed = this.options.resolveBrain ? await this.options.resolveBrain(rootReal) : null
      if (managed && managed.isOpen()) {
        return fn(managed)
      }
      const fallbackDir = typeof __dirname === 'string' ? __dirname : process.cwd()
      const brain =
        this.options.createBrain?.(rootReal) ??
        new ElixirBrain({
          workspaceRoot: rootReal,
          wasmOptions: resolveWasmOptionsFromEnv({
            isPackaged: false,
            appPath: path.resolve(fallbackDir),
            resourcesPath: ''
          })
        })
      await brain.open()
      try {
        return await fn(brain)
      } finally {
        brain.close()
      }
    })
  }

  private getBridgeStatePath(brain: ElixirBrain): string {
    return path.join(brain.brainDir, FORGE_BRIDGE_STATE_FILE)
  }

  private async readBridgeState(brain: ElixirBrain): Promise<PersistedForgeBridgeState | null> {
    const targetPath = this.getBridgeStatePath(brain)
    try {
      const raw = await readJsonSafe<unknown>(targetPath, null)
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
      const obj = raw as Partial<PersistedForgeBridgeState>
      const sanitized = sanitizeState(obj)
      return {
        schemaVersion: 1,
        initialized: obj.initialized !== false,
        goal: sanitized.goal,
        nextStep: sanitized.nextStep,
        activeError: sanitized.activeError,
        lastSource: sanitized.lastSource,
        checklist: sanitized.checklist,
        recentFiles: sanitized.recentFiles,
        touchedFiles: sanitized.touchedFiles,
        resetAtSeq:
          typeof obj.resetAtSeq === 'number' && Number.isFinite(obj.resetAtSeq) ? obj.resetAtSeq : 0,
        syncedSeq:
          typeof obj.syncedSeq === 'number' && Number.isFinite(obj.syncedSeq) ? obj.syncedSeq : 0,
        updatedAt: sanitized.updatedAt
      }
    } catch {
      return null
    }
  }

  private hydrateBridgeFromBrain(brain: ElixirBrain): PersistedForgeBridgeState {
    const goalTask = brain.getTask('legacy-goal')
    const nextTask = brain.getTask('legacy-next-step')
    const legacyChecks = brain
      .listTasks()
      .map((t) => {
        const m = /^legacy-chk-(\d+)$/.exec(t.id)
        return m ? { idx: Number(m[1]), task: t } : null
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => a.idx - b.idx)
      .map<ChecklistItem>(({ task }) => ({
        id: task.id,
        text: task.title,
        done: task.status === 'done',
        updatedAt: task.updatedAt
      }))

    const activeErrFacts = brain.getActiveFacts({ tag: 'active-error' })
    const rawErr = activeErrFacts[activeErrFacts.length - 1]?.text ?? ''
    const activeError = rawErr.replace(/^Active error:\s*/i, '').trim()

    return {
      schemaVersion: 1,
      initialized: false,
      goal: goalTask?.title ?? '',
      nextStep: nextTask?.title ?? '',
      activeError,
      lastSource: '',
      checklist: legacyChecks,
      recentFiles: [],
      touchedFiles: [],
      resetAtSeq: 0,
      syncedSeq: 0,
      updatedAt: new Date().toISOString()
    }
  }

  private async getOrHydrateBridgeState(brain: ElixirBrain): Promise<PersistedForgeBridgeState> {
    return (await this.readBridgeState(brain)) ?? this.hydrateBridgeFromBrain(brain)
  }

  private async writeBridgeState(
    brain: ElixirBrain,
    bridge: PersistedForgeBridgeState
  ): Promise<PersistedForgeBridgeState> {
    const summary = await brain.getSummary()
    const next: PersistedForgeBridgeState = {
      ...bridge,
      schemaVersion: 1,
      initialized: true,
      syncedSeq: summary.latestSeq,
      updatedAt: new Date().toISOString()
    }
    await atomicWriteJson(this.getBridgeStatePath(brain), next)
    return next
  }

  private async syncActiveErrorFact(
    brain: ElixirBrain,
    nextError: string,
    sourceModel?: string
  ): Promise<void> {
    const clean = nextError.trim()
    const activeErrFacts = brain.getActiveFacts({ tag: 'active-error' })
    const src = sourceModel?.trim() || 'elixir-forge'

    if (!clean) {
      for (const fact of activeErrFacts) {
        await brain.invalidateFact(fact.id, 'Active error cleared via MemoryStore')
      }
      return
    }

    const desiredText = `Active error: ${clean}`
    if (activeErrFacts.length === 1 && activeErrFacts[0]?.text === desiredText) {
      return
    }

    if (activeErrFacts.length > 0) {
      const primary = activeErrFacts[activeErrFacts.length - 1]!
      await brain.supersedeFact(primary.id, {
        kind: 'fact',
        text: desiredText,
        reason: 'Updated active error via MemoryStore',
        confidence: 'verified',
        sourceModel: src,
        tags: ['active-error']
      })
      for (const extra of activeErrFacts.slice(0, -1)) {
        await brain.invalidateFact(extra.id, 'Superseded active error')
      }
      return
    }

    await brain.recordFact({
      kind: 'fact',
      text: desiredText,
      reason: 'Recorded active error via MemoryStore',
      confidence: 'verified',
      sourceModel: src,
      tags: ['active-error']
    })
  }

  private async buildTaskState(brain: ElixirBrain, bridgeOverride?: PersistedForgeBridgeState): Promise<TaskState> {
    const bridge = bridgeOverride ?? (await this.getOrHydrateBridgeState(brain))
    const activeDecisions = brain.getActiveFacts({ kind: 'decision' })
    const decisions = [...activeDecisions].reverse().slice(0, 30).map(factToDecisionEntry)

    const freshness: FreshnessCheckResult[] = await brain.checkAllFreshness()
    const freshRecentEntries = freshness
      .filter(
        (f) =>
          (f.lastReadSeq ?? 0) > bridge.resetAtSeq &&
          (f.lastReadSeq ?? 0) > (f.lastEditedSeq ?? 0) &&
          f.status !== 'deleted'
      )
      .sort((a, b) => (b.lastReadSeq ?? 0) - (a.lastReadSeq ?? 0))
    const freshTouchedEntries = freshness
      .filter((f) => (f.lastEditedSeq ?? 0) > bridge.resetAtSeq && (f.lastEditedSeq ?? 0) > 0)
      .sort((a, b) => (b.lastEditedSeq ?? 0) - (a.lastEditedSeq ?? 0))

    const newerRecent = freshRecentEntries
      .filter((f) => (f.lastReadSeq ?? 0) > bridge.syncedSeq)
      .map((f) => f.relPath)
    const olderRecent = freshRecentEntries
      .filter((f) => (f.lastReadSeq ?? 0) <= bridge.syncedSeq)
      .map((f) => f.relPath)

    const newerTouched = freshTouchedEntries
      .filter((f) => (f.lastEditedSeq ?? 0) > bridge.syncedSeq)
      .map((f) => f.relPath)
    const olderTouched = freshTouchedEntries
      .filter((f) => (f.lastEditedSeq ?? 0) <= bridge.syncedSeq)
      .map((f) => f.relPath)

    const recentFiles = normalizeFileList(
      olderRecent,
      [...newerRecent, ...bridge.recentFiles],
      MAX_RECENT_FILES
    )
    const touchedFiles = normalizeFileList(
      olderTouched,
      [...newerTouched, ...bridge.touchedFiles],
      MAX_TOUCHED_FILES
    )

    return {
      schemaVersion: 1,
      goal: bridge.goal,
      nextStep: bridge.nextStep,
      activeError: bridge.activeError,
      lastSource: bridge.lastSource,
      checklist: bridge.checklist.map((item) => ({ ...item })),
      decisions,
      recentFiles,
      touchedFiles,
      updatedAt: bridge.updatedAt
    }
  }

  private async recordMemoryEventInternal(
    brain: ElixirBrain,
    input: Omit<MemoryEvent, 'id' | 'createdAt'>
  ): Promise<MemoryEvent> {
    const safeFiles = input.files ? normalizeFileList([], input.files, 20) : undefined
    const summary = input.summary.slice(0, 400)
    const source = input.source?.trim() || undefined
    const legacyId = makeId('evt')

    const unified = await brain.recordEvent({
      kind: mapMemoryEventKindToUnified(input.kind),
      sourceEngine: {
        vendor: 'elixir-forge',
        model: source || 'workspace',
        modelFamily: 'elixir-forge'
      },
      payload: {
        legacyId,
        legacyKind: input.kind,
        summary,
        ...(safeFiles && safeFiles.length > 0 ? { files: safeFiles } : {}),
        ...(source ? { source } : {})
      }
    })

    return unifiedEventToMemoryEvent(unified)
  }

  async loadState(rootDir: string): Promise<TaskState> {
    return this.withBrain(rootDir, (brain) => this.buildTaskState(brain))
  }

  async saveState(rootDir: string, state: TaskState): Promise<TaskState> {
    return this.withBrain(rootDir, async (brain) => {
      const prev = await this.getOrHydrateBridgeState(brain)
      const clean = sanitizeState(state)

      await this.syncActiveErrorFact(brain, clean.activeError, clean.lastSource)

      // Reconcile BiTemporalLedger decisions to match `clean.decisions` (newest-first).
      const existingDecisions = brain.getActiveFacts({ kind: 'decision' })
      const desiredById = new Set(clean.decisions.map((d) => d.id))
      for (const fact of existingDecisions) {
        if (!desiredById.has(fact.id)) {
          await brain.invalidateFact(fact.id, 'Removed via MemoryStore.saveState')
        }
      }
      const existingIds = new Set(existingDecisions.map((f) => f.id))
      const missingDecisions = [...clean.decisions]
        .filter((d) => !existingIds.has(d.id) && d.text.trim())
        .reverse()
      for (const dec of missingDecisions) {
        await brain.recordFact({
          kind: 'decision',
          text: dec.text.trim(),
          reason: 'Saved via MemoryStore.saveState',
          confidence: 'assumed',
          sourceModel: dec.source?.trim() || clean.lastSource || 'elixir-forge',
          tags: ['memory-decision']
        })
      }

      for (const relPath of clean.recentFiles) {
        if (await isExistingWorkspaceFile(brain.workspaceRoot, relPath)) {
          const check = await brain.checkFileFreshness(relPath)
          if (check.status === 'untracked') {
            await brain.markFileRead(relPath)
          }
        }
      }
      for (const relPath of clean.touchedFiles) {
        if (await isExistingWorkspaceFile(brain.workspaceRoot, relPath)) {
          const check = await brain.checkFileFreshness(relPath)
          if (check.status === 'untracked' || (check.lastEditedSeq ?? 0) === 0) {
            await brain.markFileEdited(relPath, 'ai')
          }
        }
      }

      const written = await this.writeBridgeState(brain, {
        schemaVersion: 1,
        initialized: true,
        goal: clean.goal,
        nextStep: clean.nextStep,
        activeError: clean.activeError,
        lastSource: clean.lastSource,
        checklist: clean.checklist,
        recentFiles: clean.recentFiles,
        touchedFiles: clean.touchedFiles,
        resetAtSeq: prev.resetAtSeq,
        syncedSeq: prev.syncedSeq,
        updatedAt: clean.updatedAt
      })

      return this.buildTaskState(brain, written)
    })
  }

  async updateMeta(rootDir: string, patch: TaskMetaPatch): Promise<TaskState> {
    return this.withBrain(rootDir, async (brain) => {
      const bridge = await this.getOrHydrateBridgeState(brain)
      if (patch.goal !== undefined) bridge.goal = patch.goal
      if (patch.nextStep !== undefined) bridge.nextStep = patch.nextStep
      if (patch.activeError !== undefined) bridge.activeError = patch.activeError
      if (patch.lastSource !== undefined) bridge.lastSource = patch.lastSource

      if (patch.activeError !== undefined) {
        await this.syncActiveErrorFact(brain, bridge.activeError, bridge.lastSource)
      }

      const written = await this.writeBridgeState(brain, bridge)
      return this.buildTaskState(brain, written)
    })
  }

  async addChecklistItem(rootDir: string, text: string): Promise<TaskState> {
    return this.withBrain(rootDir, async (brain) => {
      const trimmed = text.trim()
      if (!trimmed) return this.buildTaskState(brain)
      const bridge = await this.getOrHydrateBridgeState(brain)
      bridge.checklist.push({
        id: makeId('chk'),
        text: trimmed,
        done: false,
        updatedAt: new Date().toISOString()
      })
      const written = await this.writeBridgeState(brain, bridge)
      return this.buildTaskState(brain, written)
    })
  }

  async toggleChecklistItem(rootDir: string, id: string): Promise<TaskState> {
    return this.withBrain(rootDir, async (brain) => {
      const bridge = await this.getOrHydrateBridgeState(brain)
      const item = bridge.checklist.find((i) => i.id === id)
      if (!item) return this.buildTaskState(brain, bridge)
      item.done = !item.done
      item.updatedAt = new Date().toISOString()
      const written = await this.writeBridgeState(brain, bridge)
      return this.buildTaskState(brain, written)
    })
  }

  async removeChecklistItem(rootDir: string, id: string): Promise<TaskState> {
    return this.withBrain(rootDir, async (brain) => {
      const bridge = await this.getOrHydrateBridgeState(brain)
      bridge.checklist = bridge.checklist.filter((i) => i.id !== id)
      const written = await this.writeBridgeState(brain, bridge)
      return this.buildTaskState(brain, written)
    })
  }

  async addDecision(rootDir: string, text: string, source?: string): Promise<TaskState> {
    return this.withBrain(rootDir, async (brain) => {
      const trimmed = text.trim()
      if (!trimmed) return this.buildTaskState(brain)
      const bridge = await this.getOrHydrateBridgeState(brain)
      const cleanSource = source?.trim() || undefined
      await brain.recordFact({
        kind: 'decision',
        text: trimmed,
        reason: 'Recorded via MemoryStore',
        confidence: 'assumed',
        sourceModel: cleanSource || bridge.lastSource || 'elixir-forge',
        tags: ['memory-decision']
      })
      await this.recordMemoryEventInternal(brain, {
        kind: 'decision',
        summary: trimmed,
        ...(cleanSource ? { source: cleanSource } : {})
      })
      // Keep existing decisions capped logically in TaskState view while preserving full ledger.
      const written = await this.writeBridgeState(brain, bridge)
      return this.buildTaskState(brain, written)
    })
  }

  async removeDecision(rootDir: string, id: string): Promise<TaskState> {
    return this.withBrain(rootDir, async (brain) => {
      const fact = brain.getFact(id)
      if (fact && fact.invalidatedAtSeq === undefined) {
        await brain.invalidateFact(id, 'Removed via MemoryStore')
      }
      return this.buildTaskState(brain)
    })
  }

  async recordFiles(
    rootDir: string,
    bucket: 'recent' | 'touched',
    relPaths: string[],
    source?: string,
    options?: RecordFilesOptions
  ): Promise<TaskState> {
    return this.withBrain(rootDir, async (brain) => {
      if (relPaths.length === 0) return this.buildTaskState(brain)
      const bridge = await this.getOrHydrateBridgeState(brain)
      const normalized = normalizeFileList(
        [],
        relPaths,
        bucket === 'recent' ? MAX_RECENT_FILES : MAX_TOUCHED_FILES
      )

      if (bucket === 'recent') {
        bridge.recentFiles = normalizeFileList(bridge.recentFiles, normalized, MAX_RECENT_FILES)
      } else {
        bridge.touchedFiles = normalizeFileList(bridge.touchedFiles, normalized, MAX_TOUCHED_FILES)
      }
      if (source) bridge.lastSource = source

      if (!options?.skipBrainFreshness) {
        const includeSymbolHash = options?.includeSymbolHash !== false
        const editor: FileEditorKind = options?.editor ?? 'ai'
        for (const relPath of normalized) {
          if (!(await isExistingWorkspaceFile(brain.workspaceRoot, relPath))) continue
          if (bucket === 'recent') {
            await brain.markFileRead(relPath, { includeSymbolHash })
          } else {
            await brain.markFileEdited(relPath, editor, { includeSymbolHash })
          }
        }
      }

      const written = await this.writeBridgeState(brain, bridge)
      return this.buildTaskState(brain, written)
    })
  }

  async appendEvent(
    rootDir: string,
    input: Omit<MemoryEvent, 'id' | 'createdAt'>
  ): Promise<MemoryEvent> {
    return this.withBrain(rootDir, (brain) => this.recordMemoryEventInternal(brain, input))
  }

  async listEvents(rootDir: string, limit = 30): Promise<MemoryEvent[]> {
    if (limit <= 0) return []
    return this.withBrain(rootDir, async (brain) => {
      return brain.getRecentEvents(limit).reverse().map(unifiedEventToMemoryEvent)
    })
  }

  async resetTask(rootDir: string): Promise<TaskState> {
    return this.withBrain(rootDir, async (brain) => {
      const activeDecisions = brain.getActiveFacts({ kind: 'decision' })
      for (const fact of activeDecisions) {
        await brain.invalidateFact(fact.id, 'Task memory reset')
      }
      const activeErrors = brain.getActiveFacts({ tag: 'active-error' })
      for (const fact of activeErrors) {
        await brain.invalidateFact(fact.id, 'Task memory reset')
      }

      await this.recordMemoryEventInternal(brain, {
        kind: 'note',
        summary: 'Task memory reset.'
      })

      const summary = await brain.getSummary()
      const empty = createEmptyTaskState()
      const written = await this.writeBridgeState(brain, {
        ...empty,
        initialized: true,
        resetAtSeq: summary.latestSeq,
        syncedSeq: summary.latestSeq
      })
      return this.buildTaskState(brain, written)
    })
  }
}

/**
 * @deprecated Legacy alias preserved for existing unit tests and callers.
 * All persistence now flows through BrainMemoryStore into `.elixir-brain/`.
 */
export class JsonFileMemoryStore extends BrainMemoryStore {}

export interface StagingAcceptFreshnessItem {
  kind: 'create' | 'modify' | 'delete'
  source?: string
}

/**
 * Synchronizes FileFreshnessIndex (SHA-256 + AST symbolSha256) after StagingQueue.accept(),
 * mapping `'editor'` saves to `'user'`, AI edits to `'ai'`, and deletions via `forgetFile()`.
 */
export async function syncStagingAcceptFreshness(
  brain: ElixirBrain,
  appliedPaths: string[],
  metaByPath: ReadonlyMap<string, StagingAcceptFreshnessItem>
): Promise<void> {
  if (!brain.isOpen()) return
  for (const relPath of appliedPaths) {
    const meta = metaByPath.get(relPath)
    const editor: FileEditorKind = meta?.source === 'editor' ? 'user' : 'ai'
    if (meta?.kind === 'delete' || !(await isExistingWorkspaceFile(brain.workspaceRoot, relPath))) {
      await brain.forgetFile(relPath).catch(() => {})
    } else {
      await brain.markFileEdited(relPath, editor, { includeSymbolHash: true }).catch(() => {})
    }
  }
}

/**
 * Synchronizes FileFreshnessIndex (SHA-256 + AST symbolSha256) after CheckpointStore.restore(),
 * re-hashing restored files as `'user'` and forgetting files removed by rollback.
 */
export async function syncCheckpointRestoreFreshness(
  brain: ElixirBrain,
  restoredPaths: string[],
  removedPaths: string[]
): Promise<void> {
  if (!brain.isOpen()) return
  for (const relPath of restoredPaths) {
    if (await isExistingWorkspaceFile(brain.workspaceRoot, relPath)) {
      await brain.markFileEdited(relPath, 'user', { includeSymbolHash: true }).catch(() => {})
    } else {
      await brain.forgetFile(relPath).catch(() => {})
    }
  }
  for (const relPath of removedPaths) {
    await brain.forgetFile(relPath).catch(() => {})
  }
}
