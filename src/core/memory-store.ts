import { randomBytes } from 'node:crypto'
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { assertInsideJail, normalizeRelPath } from './workspace-jail'

const MEMORY_REL_DIR = '.elixir-forge/memory'
const STATE_FILE = 'state.json'
const EVENTS_FILE = 'events.jsonl'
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
    source?: string
  ) => Promise<TaskState>
  appendEvent: (
    rootDir: string,
    event: Omit<MemoryEvent, 'id' | 'createdAt'>
  ) => Promise<MemoryEvent>
  listEvents: (rootDir: string, limit?: number) => Promise<MemoryEvent[]>
  resetTask: (rootDir: string) => Promise<TaskState>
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

function getMemoryDir(rootReal: string): string {
  return path.join(rootReal, ...MEMORY_REL_DIR.split('/'))
}

async function writeFileAtomic(targetPath: string, content: string): Promise<void> {
  await mkdir(path.dirname(targetPath), { recursive: true })
  const tmpPath = `${targetPath}.${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmpPath, content, 'utf8')
  await rename(tmpPath, targetPath)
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
        .filter((i): i is ChecklistItem => Boolean(i && typeof i.id === 'string' && typeof i.text === 'string'))
        .map((i) => ({
          id: i.id,
          text: i.text,
          done: Boolean(i.done),
          updatedAt: typeof i.updatedAt === 'string' ? i.updatedAt : fallback.updatedAt
        }))
    : []

  const decisions = Array.isArray(obj.decisions)
    ? obj.decisions
        .filter((d): d is DecisionEntry => Boolean(d && typeof d.id === 'string' && typeof d.text === 'string'))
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
      ? normalizeFileList([], obj.recentFiles.filter((f): f is string => typeof f === 'string'), MAX_RECENT_FILES)
      : [],
    touchedFiles: Array.isArray(obj.touchedFiles)
      ? normalizeFileList([], obj.touchedFiles.filter((f): f is string => typeof f === 'string'), MAX_TOUCHED_FILES)
      : [],
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : fallback.updatedAt
  }
}

/**
 * Pure-TS local-first MemoryStore backed by an atomic JSON state snapshot
 * plus an append-only JSONL event log under `<root>/.elixir-forge/memory/`.
 */
export class JsonFileMemoryStore implements MemoryStore {
  async loadState(rootDir: string): Promise<TaskState> {
    const { rootReal } = await assertInsideJail(rootDir, '')
    const statePath = path.join(getMemoryDir(rootReal), STATE_FILE)
    try {
      const raw = await readFile(statePath, 'utf8')
      return sanitizeState(JSON.parse(raw))
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code === 'ENOENT') return createEmptyTaskState()
      return createEmptyTaskState()
    }
  }

  async saveState(rootDir: string, state: TaskState): Promise<TaskState> {
    const { rootReal } = await assertInsideJail(rootDir, '')
    const next: TaskState = {
      ...sanitizeState(state),
      updatedAt: new Date().toISOString()
    }
    const statePath = path.join(getMemoryDir(rootReal), STATE_FILE)
    await writeFileAtomic(statePath, JSON.stringify(next, null, 2))
    return next
  }

  async updateMeta(rootDir: string, patch: TaskMetaPatch): Promise<TaskState> {
    const state = await this.loadState(rootDir)
    if (patch.goal !== undefined) state.goal = patch.goal
    if (patch.nextStep !== undefined) state.nextStep = patch.nextStep
    if (patch.activeError !== undefined) state.activeError = patch.activeError
    if (patch.lastSource !== undefined) state.lastSource = patch.lastSource
    return this.saveState(rootDir, state)
  }

  async addChecklistItem(rootDir: string, text: string): Promise<TaskState> {
    const trimmed = text.trim()
    if (!trimmed) return this.loadState(rootDir)
    const state = await this.loadState(rootDir)
    state.checklist.push({
      id: makeId('chk'),
      text: trimmed,
      done: false,
      updatedAt: new Date().toISOString()
    })
    return this.saveState(rootDir, state)
  }

  async toggleChecklistItem(rootDir: string, id: string): Promise<TaskState> {
    const state = await this.loadState(rootDir)
    const item = state.checklist.find((i) => i.id === id)
    if (!item) return state
    item.done = !item.done
    item.updatedAt = new Date().toISOString()
    return this.saveState(rootDir, state)
  }

  async removeChecklistItem(rootDir: string, id: string): Promise<TaskState> {
    const state = await this.loadState(rootDir)
    state.checklist = state.checklist.filter((i) => i.id !== id)
    return this.saveState(rootDir, state)
  }

  async addDecision(rootDir: string, text: string, source?: string): Promise<TaskState> {
    const trimmed = text.trim()
    if (!trimmed) return this.loadState(rootDir)
    const state = await this.loadState(rootDir)
    state.decisions.unshift({
      id: makeId('dec'),
      text: trimmed,
      source,
      createdAt: new Date().toISOString()
    })
    if (state.decisions.length > 30) {
      state.decisions = state.decisions.slice(0, 30)
    }
    const saved = await this.saveState(rootDir, state)
    await this.appendEvent(rootDir, {
      kind: 'decision',
      summary: trimmed,
      source
    })
    return saved
  }

  async removeDecision(rootDir: string, id: string): Promise<TaskState> {
    const state = await this.loadState(rootDir)
    state.decisions = state.decisions.filter((d) => d.id !== id)
    return this.saveState(rootDir, state)
  }

  async recordFiles(
    rootDir: string,
    bucket: 'recent' | 'touched',
    relPaths: string[],
    source?: string
  ): Promise<TaskState> {
    if (relPaths.length === 0) return this.loadState(rootDir)
    const state = await this.loadState(rootDir)
    if (bucket === 'recent') {
      state.recentFiles = normalizeFileList(state.recentFiles, relPaths, MAX_RECENT_FILES)
    } else {
      state.touchedFiles = normalizeFileList(state.touchedFiles, relPaths, MAX_TOUCHED_FILES)
    }
    if (source) state.lastSource = source
    return this.saveState(rootDir, state)
  }

  async appendEvent(
    rootDir: string,
    input: Omit<MemoryEvent, 'id' | 'createdAt'>
  ): Promise<MemoryEvent> {
    const { rootReal } = await assertInsideJail(rootDir, '')
    const memDir = getMemoryDir(rootReal)
    await mkdir(memDir, { recursive: true })

    const safeFiles = input.files
      ? normalizeFileList([], input.files, 20)
      : undefined

    const event: MemoryEvent = {
      id: makeId('evt'),
      kind: input.kind,
      summary: input.summary.slice(0, 400),
      ...(safeFiles && safeFiles.length > 0 ? { files: safeFiles } : {}),
      ...(input.source ? { source: input.source } : {}),
      createdAt: new Date().toISOString()
    }

    const eventsPath = path.join(memDir, EVENTS_FILE)
    await appendFile(eventsPath, `${JSON.stringify(event)}\n`, 'utf8')
    return event
  }

  async listEvents(rootDir: string, limit = 30): Promise<MemoryEvent[]> {
    const { rootReal } = await assertInsideJail(rootDir, '')
    const eventsPath = path.join(getMemoryDir(rootReal), EVENTS_FILE)
    let raw: string
    try {
      raw = await readFile(eventsPath, 'utf8')
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code === 'ENOENT') return []
      throw err
    }

    const out: MemoryEvent[] = []
    const lines = raw.split(/\r?\n/)
    for (let i = lines.length - 1; i >= 0 && out.length < limit; i -= 1) {
      const line = lines[i].trim()
      if (!line) continue
      try {
        const parsed = JSON.parse(line) as MemoryEvent
        if (parsed && typeof parsed.id === 'string' && typeof parsed.kind === 'string') {
          out.push(parsed)
        }
      } catch {
        // Skip malformed trailing line gracefully.
      }
    }
    return out
  }

  async resetTask(rootDir: string): Promise<TaskState> {
    const fresh = await this.saveState(rootDir, createEmptyTaskState())
    await this.appendEvent(rootDir, {
      kind: 'note',
      summary: 'Task memory reset.'
    })
    return fresh
  }
}
