import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { normalizeRelPath } from '../security/folder-jail.js'
import { appendJsonlLine, readJsonlSafe } from '../storage/atomic-jsonl.js'
import {
  assertNotAborted,
  BrainError,
  type TaskNode,
  type TaskStatus
} from '../types/contracts.js'

export interface CreateTaskInput {
  id?: string
  title: string
  deps?: string[]
  ownedFiles?: string[]
  contractRefs?: string[]
  verifyCmd?: string
}

export interface PersistedTaskRecord extends TaskNode {
  worker?: string
  createdAt: string
  updatedAt: string
}

type TaskMutation =
  | { op: 'create'; task: PersistedTaskRecord }
  | { op: 'update_deps'; taskId: string; deps: string[]; updatedAt: string }
  | {
      op: 'transition'
      taskId: string
      status: TaskStatus
      worker?: string
      worktreePath?: string
      handoverSummary?: string
      updatedAt: string
    }

function sanitizeTaskId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  if (!cleaned) {
    throw new BrainError('VALIDATION_ERROR', `Invalid task id: "${raw}"`) 
  }
  return cleaned
}

function pathsOverlap(a: string, b: string): boolean {
  if (a === b) return true
  if (a.startsWith(`${b}/`) || b.startsWith(`${a}/`)) return true
  return false
}

export function findOwnedFileConflicts(filesA: string[], filesB: string[]): string[] {
  const conflicts = new Set<string>()
  for (const a of filesA) {
    for (const b of filesB) {
      if (pathsOverlap(a, b)) conflicts.add(a)
    }
  }
  return Array.from(conflicts)
}

export class TaskDagStore {
  private readonly storePath: string
  private readonly tasksById = new Map<string, PersistedTaskRecord>()
  private readonly order: string[] = []
  private corruptLineCount = 0
  private loaded = false

  constructor(brainDir: string) {
    this.storePath = path.join(brainDir, 'tasks.jsonl')
  }

  async load(
    onCorruptLine?: (info: { file: string; lineNumber: number; error: string }) => void,
    signal?: AbortSignal
  ): Promise<void> {
    assertNotAborted(signal)
    const res = await readJsonlSafe<TaskMutation>(this.storePath, signal)
    this.tasksById.clear()
    this.order.length = 0
    this.corruptLineCount = res.corruptLines.length

    for (const bad of res.corruptLines) {
      onCorruptLine?.({ file: this.storePath, lineNumber: bad.lineNumber, error: bad.error })
    }
    for (const mut of res.records) {
      this.applyMutation(mut)
    }
    this.recomputeReadiness()
    this.loaded = true
  }

  private assertLoaded(): void {
    if (!this.loaded) {
      throw new BrainError('NOT_INITIALIZED', 'TaskDagStore must be loaded before use.')
    }
  }

  private applyMutation(mut: TaskMutation): void {
    if (!mut || typeof mut !== 'object') return
    if (mut.op === 'create' && mut.task) {
      this.tasksById.set(mut.task.id, structuredClone(mut.task))
      if (!this.order.includes(mut.task.id)) this.order.push(mut.task.id)
    } else if (mut.op === 'update_deps') {
      const task = this.tasksById.get(mut.taskId)
      if (task) {
        task.deps = [...mut.deps]
        task.updatedAt = mut.updatedAt
      }
    } else if (mut.op === 'transition') {
      const task = this.tasksById.get(mut.taskId)
      if (task) {
        task.status = mut.status
        if (mut.worker !== undefined) task.worker = mut.worker
        if (mut.worktreePath !== undefined) task.worktreePath = mut.worktreePath
        if (mut.handoverSummary !== undefined) task.handoverSummary = mut.handoverSummary
        task.updatedAt = mut.updatedAt
      }
    }
  }

  private depsAreDone(task: PersistedTaskRecord): boolean {
    return task.deps.every((depId) => this.tasksById.get(depId)?.status === 'done')
  }

  private recomputeReadiness(): void {
    for (const task of this.tasksById.values()) {
      if (task.status === 'pending' && this.depsAreDone(task)) {
        task.status = 'ready'
      } else if (task.status === 'ready' && !this.depsAreDone(task)) {
        task.status = 'pending'
      }
    }
  }

  private hasCycleWithProposedEdge(taskId: string, proposedDeps: string[]): boolean {
    // Check if any node reachable from proposedDeps leads back to taskId.
    const visited = new Set<string>()
    const stack = [...proposedDeps]
    while (stack.length > 0) {
      const curr = stack.pop()!
      if (curr === taskId) return true
      if (visited.has(curr)) continue
      visited.add(curr)
      const node = this.tasksById.get(curr)
      if (!node) continue
      for (const nextDep of node.deps) {
        stack.push(nextDep)
      }
    }
    return false
  }

  private validateDeps(taskId: string, rawDeps: string[]): string[] {
    const deps = Array.from(new Set(rawDeps.map((d) => d.trim()).filter(Boolean)))
    for (const depId of deps) {
      if (depId === taskId) {
        throw new BrainError('CONFLICT', `Task "${taskId}" cannot depend on itself.`)
      }
      if (!this.tasksById.has(depId)) {
        throw new BrainError('NOT_FOUND', `Missing dependency task "${depId}" for "${taskId}".`)
      }
    }
    if (this.hasCycleWithProposedEdge(taskId, deps)) {
      throw new BrainError(
        'CONFLICT',
        `Adding dependencies [${deps.join(', ')}] to "${taskId}" would create a DAG cycle.`
      )
    }
    return deps
  }

  private findActiveFileCollisions(task: PersistedTaskRecord): Array<{ taskId: string; files: string[] }> {
    if (task.ownedFiles.length === 0) return []
    const collisions: Array<{ taskId: string; files: string[] }> = []
    for (const other of this.tasksById.values()) {
      if (other.id === task.id) continue
      if (other.status !== 'in_progress' && other.status !== 'review') continue
      const overlap = findOwnedFileConflicts(task.ownedFiles, other.ownedFiles)
      if (overlap.length > 0) {
        collisions.push({ taskId: other.id, files: overlap })
      }
    }
    return collisions
  }

  getCorruptLineCount(): number {
    return this.corruptLineCount
  }

  getCount(): number {
    return this.tasksById.size
  }

  getTask(taskId: string): PersistedTaskRecord | undefined {
    this.assertLoaded()
    const found = this.tasksById.get(taskId)
    return found ? structuredClone(found) : undefined
  }

  listTasks(status?: TaskStatus): PersistedTaskRecord[] {
    this.assertLoaded()
    const out: PersistedTaskRecord[] = []
    for (const id of this.order) {
      const task = this.tasksById.get(id)
      if (!task) continue
      if (status && task.status !== status) continue
      out.push(structuredClone(task))
    }
    return out
  }

  /**
   * Returns tasks eligible to run right now:
   * all dependencies are 'done', status is 'ready' or 'gate_failed',
   * and ownedFiles[] do not overlap with any currently active task.
   */
  getReadyTasks(): PersistedTaskRecord[] {
    this.assertLoaded()
    this.recomputeReadiness()
    const ready: PersistedTaskRecord[] = []
    for (const id of this.order) {
      const task = this.tasksById.get(id)
      if (!task) continue
      if (task.status !== 'ready' && task.status !== 'gate_failed') continue
      if (!this.depsAreDone(task)) continue
      if (this.findActiveFileCollisions(task).length > 0) continue
      ready.push(structuredClone(task))
    }
    return ready
  }

  async createTask(input: CreateTaskInput, signal?: AbortSignal): Promise<PersistedTaskRecord> {
    this.assertLoaded()
    assertNotAborted(signal)

    const title = input.title?.trim()
    if (!title) throw new BrainError('VALIDATION_ERROR', 'Task title cannot be empty.')

    const id = input.id
      ? sanitizeTaskId(input.id)
      : `task_${this.order.length + 1}_${randomBytes(2).toString('hex')}`
    if (this.tasksById.has(id)) {
      throw new BrainError('CONFLICT', `Task "${id}" already exists.`)
    }

    const deps = this.validateDeps(id, input.deps ?? [])
    const ownedFiles = Array.from(
      new Set((input.ownedFiles ?? []).map((p) => normalizeRelPath(p)))
    ).sort()
    const contractRefs = Array.from(
      new Set((input.contractRefs ?? []).map((c) => c.trim()).filter(Boolean))
    )

    const now = new Date().toISOString()
    const task: PersistedTaskRecord = {
      id,
      title,
      deps,
      status: deps.every((d) => this.tasksById.get(d)?.status === 'done') ? 'ready' : 'pending',
      ownedFiles,
      contractRefs,
      ...(input.verifyCmd?.trim() ? { verifyCmd: input.verifyCmd.trim() } : {}),
      createdAt: now,
      updatedAt: now
    }

    const mut: TaskMutation = { op: 'create', task }
    await appendJsonlLine(this.storePath, mut, signal)
    this.applyMutation(mut)
    this.recomputeReadiness()
    return structuredClone(this.tasksById.get(id)!)
  }

  async updateTaskDeps(
    taskId: string,
    depsInput: string[],
    signal?: AbortSignal
  ): Promise<PersistedTaskRecord> {
    this.assertLoaded()
    assertNotAborted(signal)
    const existing = this.tasksById.get(taskId)
    if (!existing) throw new BrainError('NOT_FOUND', `Task not found: "${taskId}"`)
    if (existing.status === 'done') {
      throw new BrainError('CONFLICT', `Cannot modify dependencies of completed task "${taskId}".`)
    }
    const deps = this.validateDeps(taskId, depsInput)
    const mut: TaskMutation = {
      op: 'update_deps',
      taskId,
      deps,
      updatedAt: new Date().toISOString()
    }
    await appendJsonlLine(this.storePath, mut, signal)
    this.applyMutation(mut)
    this.recomputeReadiness()
    return structuredClone(this.tasksById.get(taskId)!)
  }

  async claimTask(
    taskId: string,
    options?: { worker?: string; worktreePath?: string; signal?: AbortSignal }
  ): Promise<PersistedTaskRecord> {
    this.assertLoaded()
    assertNotAborted(options?.signal)
    const task = this.tasksById.get(taskId)
    if (!task) throw new BrainError('NOT_FOUND', `Task not found: "${taskId}"`)
    if (task.status === 'done') {
      throw new BrainError('CONFLICT', `Task "${taskId}" is already done.`)
    }
    if (task.status === 'in_progress' || task.status === 'review') {
      throw new BrainError('CONFLICT', `Task "${taskId}" is already ${task.status}.`)
    }
    if (!this.depsAreDone(task)) {
      const pending = task.deps.filter((d) => this.tasksById.get(d)?.status !== 'done')
      throw new BrainError(
        'CONFLICT',
        `Task "${taskId}" is blocked by incomplete dependencies: [${pending.join(', ')}].`
      )
    }
    const collisions = this.findActiveFileCollisions(task)
    if (collisions.length > 0) {
      const detail = collisions.map((c) => `${c.taskId} (${c.files.join(', ')})`).join('; ')
      throw new BrainError(
        'CONFLICT',
        `Cannot claim "${taskId}" due to ownedFiles collision with active task(s): ${detail}`
      )
    }

    const mut: TaskMutation = {
      op: 'transition',
      taskId,
      status: 'in_progress',
      ...(options?.worker ? { worker: options.worker } : {}),
      ...(options?.worktreePath ? { worktreePath: options.worktreePath } : {}),
      updatedAt: new Date().toISOString()
    }
    await appendJsonlLine(this.storePath, mut, options?.signal)
    this.applyMutation(mut)
    return structuredClone(this.tasksById.get(taskId)!)
  }

  async markGateFailed(
    taskId: string,
    handoverSummary: string,
    signal?: AbortSignal
  ): Promise<PersistedTaskRecord> {
    this.assertLoaded()
    assertNotAborted(signal)
    const task = this.tasksById.get(taskId)
    if (!task) throw new BrainError('NOT_FOUND', `Task not found: "${taskId}"`)
    if (task.status !== 'in_progress' && task.status !== 'review') {
      throw new BrainError(
        'CONFLICT',
        `Cannot mark task "${taskId}" as gate_failed from status "${task.status}".`
      )
    }
    const mut: TaskMutation = {
      op: 'transition',
      taskId,
      status: 'gate_failed',
      handoverSummary: handoverSummary.trim(),
      updatedAt: new Date().toISOString()
    }
    await appendJsonlLine(this.storePath, mut, signal)
    this.applyMutation(mut)
    return structuredClone(this.tasksById.get(taskId)!)
  }

  async submitForReview(
    taskId: string,
    handoverSummary: string,
    signal?: AbortSignal
  ): Promise<PersistedTaskRecord> {
    this.assertLoaded()
    assertNotAborted(signal)
    const task = this.tasksById.get(taskId)
    if (!task) throw new BrainError('NOT_FOUND', `Task not found: "${taskId}"`)
    if (task.status !== 'in_progress') {
      throw new BrainError(
        'CONFLICT',
        `Task "${taskId}" must be in_progress before submitting for review (currently "${task.status}").`
      )
    }
    const mut: TaskMutation = {
      op: 'transition',
      taskId,
      status: 'review',
      handoverSummary: handoverSummary.trim(),
      updatedAt: new Date().toISOString()
    }
    await appendJsonlLine(this.storePath, mut, signal)
    this.applyMutation(mut)
    return structuredClone(this.tasksById.get(taskId)!)
  }

  async completeTask(
    taskId: string,
    handoverSummary?: string,
    signal?: AbortSignal
  ): Promise<PersistedTaskRecord> {
    this.assertLoaded()
    assertNotAborted(signal)
    const task = this.tasksById.get(taskId)
    if (!task) throw new BrainError('NOT_FOUND', `Task not found: "${taskId}"`)
    if (!this.depsAreDone(task)) {
      throw new BrainError(
        'CONFLICT',
        `Cannot complete "${taskId}" while dependencies are incomplete.`
      )
    }
    const mut: TaskMutation = {
      op: 'transition',
      taskId,
      status: 'done',
      ...(handoverSummary !== undefined ? { handoverSummary: handoverSummary.trim() } : {}),
      updatedAt: new Date().toISOString()
    }
    await appendJsonlLine(this.storePath, mut, signal)
    this.applyMutation(mut)
    this.recomputeReadiness()
    return structuredClone(this.tasksById.get(taskId)!)
  }
}
