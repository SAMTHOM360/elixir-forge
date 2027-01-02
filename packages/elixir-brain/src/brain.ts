import { EventEmitter } from 'node:events'
import { mkdir, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  WasmRepoMapBuilder,
  type BuildRepoMapOptions,
  type RepoMapResult
} from './ast/repo-map.js'
import type { WasmLoaderOptions } from './ast/wasm-loader.js'
import {
  ContextCompiler,
  type CompileContextOptions,
  type CompiledContext
} from './compiler/context-compiler.js'
import { FileFreshnessIndex } from './freshness/file-freshness.js'
import { BiTemporalLedger, type ConflictCandidate } from './memory/bitemporal-ledger.js'
import { CanonicalEventLog, type CompiledTurn } from './memory/event-log.js'
import { resolveJailedPath, type JailedPathResolution } from './security/folder-jail.js'
import {
  buildCompactReviewPacket,
  executeCriticArbiterLoop,
  SwarmBlackboard,
  type ArbiterReviewInput,
  type ArbiterRuling,
  type BlackboardEntry,
  type CompactReviewPacket,
  type CriticArbiterLoopResult,
  type CriticVerdict,
  type PostBlackboardInput,
  type QueryBlackboardOptions,
  type ReviewRevisionContext
} from './swarm/blackboard.js'
import {
  runDeterministicGate,
  type DeterministicGateResult,
  type GateCommandSpec
} from './swarm/deterministic-gate.js'
import {
  evaluateSwarmTriage,
  type SwarmTriageDecision,
  type SwarmTriageOptions
} from './swarm/triage.js'
import {
  WorktreeManager,
  type GitWorktreeEntry,
  type ManagedWorktreeRecord,
  type MergeWorktreeOptions,
  type MergeWorktreeResult,
  type WorktreeDiffReport,
  type WorktreeProvisionPolicy
} from './swarm/worktree-manager.js'
import {
  TaskDagStore,
  type CreateTaskInput,
  type PersistedTaskRecord
} from './tasks/task-dag.js'
import {
  assertNotAborted,
  BrainError,
  type BrainEventMap,
  type BrainSnapshotSummary,
  type FactConfidence,
  type FileEditorKind,
  type FileFreshnessEntry,
  type FreshnessCheckResult,
  type RecordEventInput,
  type RecordFactInput,
  type SourceEngine,
  type TaskStatus,
  type TemporalFact,
  type TemporalFactKind,
  type UnifiedEvent
} from './types/contracts.js'

export interface ElixirBrainOptions {
  workspaceRoot: string
  brainDir?: string
  worktreesDir?: string
  wasmOptions?: WasmLoaderOptions
}

export interface BrainSwarmTriageOptions
  extends Omit<SwarmTriageOptions, 'allTasks'> {
  includeAstCoupling?: boolean
  repoMapOptions?: BuildRepoMapOptions
  checkDirtyWorkspace?: boolean
}

export interface BrainCreateWorktreeOptions {
  taskId: string
  ownedFiles?: string[]
  branchName?: string
  baseRef?: string
  provisionPolicy?: WorktreeProvisionPolicy
  claimTask?: boolean
  worker?: string
  signal?: AbortSignal
}

export interface BrainDeterministicGateOptions {
  taskId?: string
  worktreePath?: string
  steps?: GateCommandSpec[]
  verifyCmd?: string
  enforceOwnedFiles?: boolean
  failFast?: boolean
  maxOutputBytes?: number
  updateTaskOnFailure?: boolean
  signal?: AbortSignal
}

export interface BrainBuildReviewPacketOptions {
  taskId: string
  gateResult: DeterministicGateResult
  frozenContractFiles?: string[]
  targetTokens?: number
  signal?: AbortSignal
}

export interface BrainCriticArbiterOptions {
  taskId: string
  steps?: GateCommandSpec[]
  verifyCmd?: string
  gateResult?: DeterministicGateResult
  enforceOwnedFiles?: boolean
  frozenContractFiles?: string[]
  targetPacketTokens?: number
  maxRounds?: number
  alwaysRunArbiter?: boolean
  critic: (
    packet: CompactReviewPacket,
    round: number,
    signal?: AbortSignal
  ) => Promise<CriticVerdict>
  arbiter?: (input: ArbiterReviewInput, signal?: AbortSignal) => Promise<ArbiterRuling>
  onRevisionRequested?: (
    context: ReviewRevisionContext,
    signal?: AbortSignal
  ) => Promise<boolean | void>
  signal?: AbortSignal
}

export interface BrainMergeWorktreeOptions extends MergeWorktreeOptions {
  updateFreshness?: boolean
  recordEvent?: boolean
  completeTask?: boolean
  handoverSummary?: string
  sourceEngine?: SourceEngine
}

export class ElixirBrain {
  readonly workspaceRoot: string
  readonly brainDir: string

  private readonly emitter = new EventEmitter()
  private readonly eventLog: CanonicalEventLog
  private readonly ledger: BiTemporalLedger
  private readonly freshness: FileFreshnessIndex
  private readonly repoMap: WasmRepoMapBuilder
  private readonly tasks: TaskDagStore
  private readonly compiler: ContextCompiler
  private readonly worktrees: WorktreeManager
  private readonly blackboard: SwarmBlackboard
  private opened = false

  constructor(options: ElixirBrainOptions) {
    if (!options?.workspaceRoot?.trim()) {
      throw new BrainError('VALIDATION_ERROR', 'ElixirBrain requires a non-empty workspaceRoot.')
    }
    this.workspaceRoot = path.resolve(options.workspaceRoot)
    this.brainDir = options.brainDir
      ? path.resolve(options.brainDir)
      : path.join(this.workspaceRoot, '.elixir-brain')
    this.eventLog = new CanonicalEventLog(this.brainDir)
    this.ledger = new BiTemporalLedger(this.brainDir)
    this.freshness = new FileFreshnessIndex(this.workspaceRoot, this.brainDir)
    this.repoMap = new WasmRepoMapBuilder(this.workspaceRoot, options.wasmOptions)
    this.tasks = new TaskDagStore(this.brainDir)
    this.worktrees = new WorktreeManager(this.workspaceRoot, this.brainDir, options.worktreesDir)
    this.blackboard = new SwarmBlackboard(this.brainDir)
    this.compiler = new ContextCompiler({
      workspaceRoot: this.workspaceRoot,
      getLatestSeq: () => this.eventLog.getLatestSeq(),
      compileHistoryForEngine: (targetEngine, opts) =>
        this.eventLog.compileForEngine(targetEngine, opts),
      getActiveFacts: (opts) => this.ledger.getActiveFacts(opts),
      getStaleAlerts: (signal) => this.freshness.getStaleAlerts(signal),
      getReadyTasks: () => this.tasks.getReadyTasks(),
      getTask: (taskId) => this.tasks.getTask(taskId),
      listTasks: (status) => this.tasks.listTasks(status),
      buildRepoMap: (opts) => this.buildRepoMap(opts)
    })
  }

  on<K extends keyof BrainEventMap>(
    event: K,
    listener: (payload: BrainEventMap[K]) => void
  ): () => void {
    this.emitter.on(event, listener)
    return () => {
      this.emitter.off(event, listener)
    }
  }

  private emit<K extends keyof BrainEventMap>(event: K, payload: BrainEventMap[K]): void {
    this.emitter.emit(event, payload)
  }

  isOpen(): boolean {
    return this.opened
  }

  private assertOpen(): void {
    if (!this.opened) {
      throw new BrainError('NOT_INITIALIZED', 'ElixirBrain is not open. Call open() first.')
    }
  }

  async open(signal?: AbortSignal): Promise<BrainSnapshotSummary> {
    assertNotAborted(signal)
    await mkdir(this.brainDir, { recursive: true })
    const onCorruptLine = (info: { file: string; lineNumber: number; error: string }) => {
      this.emit('corruptLineSkipped', info)
    }

    await this.eventLog.load(onCorruptLine, signal)
    await this.ledger.load(onCorruptLine, signal)
    await this.freshness.load(signal)
    await this.tasks.load(onCorruptLine, signal)
    await this.worktrees.load(signal)
    await this.blackboard.load(onCorruptLine, signal)

    // Keep monotonic seq ahead of all persisted ledger, blackboard, and freshness mutations.
    this.eventLog.syncMinSeq(
      Math.max(
        this.ledger.getMaxObservedSeq(),
        this.blackboard.getMaxObservedSeq(),
        this.freshness.getMaxObservedSeq()
      )
    )
    this.opened = true

    const summary = await this.getSummary(signal)
    this.emit('initialized', summary)
    return summary
  }

  close(): void {
    this.opened = false
    this.emitter.removeAllListeners()
  }

  async getSummary(signal?: AbortSignal): Promise<BrainSnapshotSummary> {
    this.assertOpen()
    const checks = await this.freshness.checkAll(signal)
    const staleFileCount = checks.filter((c) => c.status === 'stale').length
    const deletedFileCount = checks.filter((c) => c.status === 'deleted').length
    return {
      workspaceRoot: this.workspaceRoot,
      latestSeq: this.eventLog.getLatestSeq(),
      eventCount: this.eventLog.getCount(),
      activeFactCount: this.ledger.getActiveCount(),
      totalFactCount: this.ledger.getTotalCount(),
      trackedFileCount: this.freshness.getTrackedCount(),
      staleFileCount,
      deletedFileCount,
      taskCount: this.tasks.getCount(),
      readyTaskCount: this.tasks.getReadyTasks().length,
      activeWorktreeCount: this.worktrees.getActiveCount(),
      unresolvedBlackboardCount: this.blackboard.getUnresolvedCount(),
      corruptLogLines:
        this.eventLog.getCorruptLineCount() +
        this.ledger.getCorruptLineCount() +
        this.tasks.getCorruptLineCount() +
        this.blackboard.getCorruptLineCount()
    }
  }

  async resolvePath(rawRelPath: string, signal?: AbortSignal): Promise<JailedPathResolution> {
    this.assertOpen()
    return resolveJailedPath(this.workspaceRoot, rawRelPath, { signal })
  }

  // --- Canonical Events & Cross-Vendor Replay ---

  async recordEvent(input: RecordEventInput, signal?: AbortSignal): Promise<UnifiedEvent> {
    this.assertOpen()
    const ev = await this.eventLog.append(input, signal)
    this.emit('eventRecorded', ev)
    return ev
  }

  getRecentEvents(limit = 20): UnifiedEvent[] {
    this.assertOpen()
    return this.eventLog.getRecent(limit)
  }

  getEventRange(fromSeq = 1, toSeq = Number.MAX_SAFE_INTEGER): UnifiedEvent[] {
    this.assertOpen()
    return this.eventLog.getRange(fromSeq, toSeq)
  }

  compileHistoryForEngine(
    targetEngine: SourceEngine,
    options?: { limit?: number; fromSeq?: number }
  ): CompiledTurn[] {
    this.assertOpen()
    return this.eventLog.compileForEngine(targetEngine, options)
  }

  // --- Bi-Temporal Fact & Decision Ledger ---

  async recordFact(input: RecordFactInput, signal?: AbortSignal): Promise<TemporalFact> {
    this.assertOpen()
    assertNotAborted(signal)
    const seq = this.eventLog.allocateSeq()
    const fact = await this.ledger.recordFact(input, seq, signal)
    this.emit('factRecorded', fact)
    return fact
  }

  async supersedeFact(
    targetId: string,
    replacement: RecordFactInput,
    signal?: AbortSignal
  ): Promise<{ oldFact: TemporalFact; newFact: TemporalFact }> {
    this.assertOpen()
    assertNotAborted(signal)
    const seq = this.eventLog.allocateSeq()
    const result = await this.ledger.supersede(targetId, replacement, seq, signal)
    this.emit('factSuperseded', result)
    return result
  }

  async invalidateFact(
    targetId: string,
    reason: string,
    signal?: AbortSignal
  ): Promise<TemporalFact> {
    this.assertOpen()
    assertNotAborted(signal)
    const seq = this.eventLog.allocateSeq()
    const fact = await this.ledger.invalidate(targetId, reason, seq, signal)
    this.emit('factInvalidated', fact)
    return fact
  }

  getFact(id: string): TemporalFact | undefined {
    this.assertOpen()
    return this.ledger.getFact(id)
  }

  getActiveFacts(options?: {
    kind?: TemporalFactKind
    confidence?: FactConfidence
    tag?: string
    asOfSeq?: number
  }): TemporalFact[] {
    this.assertOpen()
    return this.ledger.getActiveFacts(options)
  }

  getFactHistory(factId: string): TemporalFact[] {
    this.assertOpen()
    return this.ledger.getFactHistory(factId)
  }

  findPotentialConflicts(candidateText: string, candidateTags?: string[]): ConflictCandidate[] {
    this.assertOpen()
    return this.ledger.findPotentialConflicts(candidateText, candidateTags)
  }

  // --- SHA-256 File Freshness Index ---

  async computeSymbolSha256(
    rawRelPath: string,
    signal?: AbortSignal
  ): Promise<string | undefined> {
    this.assertOpen()
    const info = await this.repoMap.parseSingleFile(rawRelPath, signal)
    return info?.symbolSha256
  }

  async markFileRead(
    rawRelPath: string,
    options?: { symbolSha256?: string; includeSymbolHash?: boolean; signal?: AbortSignal }
  ): Promise<FileFreshnessEntry> {
    this.assertOpen()
    assertNotAborted(options?.signal)
    const symbolSha256 =
      options?.symbolSha256 ??
      (options?.includeSymbolHash ? await this.computeSymbolSha256(rawRelPath, options?.signal) : undefined)
    const seq = this.eventLog.allocateSeq()
    const entry = await this.freshness.markRead(rawRelPath, seq, {
      symbolSha256,
      signal: options?.signal
    })
    this.emit('fileFreshnessUpdated', entry)
    return entry
  }

  async markFileEdited(
    rawRelPath: string,
    editor: FileEditorKind,
    options?: { symbolSha256?: string; includeSymbolHash?: boolean; signal?: AbortSignal }
  ): Promise<FileFreshnessEntry> {
    this.assertOpen()
    assertNotAborted(options?.signal)
    const symbolSha256 =
      options?.symbolSha256 ??
      (options?.includeSymbolHash ? await this.computeSymbolSha256(rawRelPath, options?.signal) : undefined)
    const seq = this.eventLog.allocateSeq()
    const entry = await this.freshness.markEdited(rawRelPath, seq, editor, {
      symbolSha256,
      signal: options?.signal
    })
    this.emit('fileFreshnessUpdated', entry)
    return entry
  }

  async forgetFile(rawRelPath: string, signal?: AbortSignal): Promise<boolean> {
    this.assertOpen()
    return this.freshness.forget(rawRelPath, signal)
  }

  async checkFileFreshness(
    rawRelPath: string,
    signal?: AbortSignal
  ): Promise<FreshnessCheckResult> {
    this.assertOpen()
    return this.freshness.checkFile(rawRelPath, signal)
  }

  async checkAllFreshness(signal?: AbortSignal): Promise<FreshnessCheckResult[]> {
    this.assertOpen()
    return this.freshness.checkAll(signal)
  }

  async getStaleAlerts(signal?: AbortSignal): Promise<FreshnessCheckResult[]> {
    this.assertOpen()
    return this.freshness.getStaleAlerts(signal)
  }

  // --- WASM AST RepoMap (0 AI Calls) ---

  async buildRepoMap(options?: BuildRepoMapOptions): Promise<RepoMapResult> {
    this.assertOpen()
    const result = await this.repoMap.build(options)
    this.emit('repoMapBuilt', {
      filesIndexed: result.filesIndexed,
      estimatedTokens: result.estimatedTokens,
      cacheHits: result.cacheHits
    })
    return result
  }

  // --- Cache-Aware Context Compiler ---

  async compileContext(options: CompileContextOptions): Promise<CompiledContext> {
    this.assertOpen()
    const result = await this.compiler.compile(options)
    this.emit('contextCompiled', {
      targetEngine: result.targetEngine,
      prefixSha256: result.prefix.sha256,
      prefixTokens: result.prefix.estimatedTokens,
      tailTokens: result.tail.estimatedTokens,
      totalTokens: result.totalEstimatedTokens,
      strippedTurnCount: result.tail.strippedTurnCount
    })
    return result
  }

  // --- Dependency Task DAG (Beads-style, 0 AI Calls) ---

  async createTask(input: CreateTaskInput, signal?: AbortSignal): Promise<PersistedTaskRecord> {
    this.assertOpen()
    const task = await this.tasks.createTask(input, signal)
    this.emit('taskCreated', task)
    return task
  }

  async updateTaskDeps(
    taskId: string,
    deps: string[],
    signal?: AbortSignal
  ): Promise<PersistedTaskRecord> {
    this.assertOpen()
    const task = await this.tasks.updateTaskDeps(taskId, deps, signal)
    this.emit('taskUpdated', task)
    return task
  }

  getTask(taskId: string): PersistedTaskRecord | undefined {
    this.assertOpen()
    return this.tasks.getTask(taskId)
  }

  listTasks(status?: TaskStatus): PersistedTaskRecord[] {
    this.assertOpen()
    return this.tasks.listTasks(status)
  }

  getReadyTasks(): PersistedTaskRecord[] {
    this.assertOpen()
    return this.tasks.getReadyTasks()
  }

  async claimTask(
    taskId: string,
    options?: { worker?: string; worktreePath?: string; signal?: AbortSignal }
  ): Promise<PersistedTaskRecord> {
    this.assertOpen()
    const task = await this.tasks.claimTask(taskId, options)
    this.emit('taskUpdated', task)
    return task
  }

  async markTaskGateFailed(
    taskId: string,
    handoverSummary: string,
    signal?: AbortSignal
  ): Promise<PersistedTaskRecord> {
    this.assertOpen()
    const task = await this.tasks.markGateFailed(taskId, handoverSummary, signal)
    this.emit('taskUpdated', task)
    return task
  }

  async submitTaskForReview(
    taskId: string,
    handoverSummary: string,
    signal?: AbortSignal
  ): Promise<PersistedTaskRecord> {
    this.assertOpen()
    const task = await this.tasks.submitForReview(taskId, handoverSummary, signal)
    this.emit('taskUpdated', task)
    return task
  }

  async completeTask(
    taskId: string,
    handoverSummary?: string,
    signal?: AbortSignal
  ): Promise<PersistedTaskRecord> {
    this.assertOpen()
    const task = await this.tasks.completeTask(taskId, handoverSummary, signal)
    this.emit('taskUpdated', task)
    return task
  }

  // --- Universe B Worktree Swarm, Deterministic Gate & Blackboard ---

  async evaluateSwarmTriage(
    options: BrainSwarmTriageOptions = {}
  ): Promise<SwarmTriageDecision> {
    this.assertOpen()
    assertNotAborted(options.signal)

    const allTasks = this.tasks.listTasks()
    let repoMap = options.repoMap
    if (!repoMap && !options.fileAsts && options.includeAstCoupling !== false) {
      repoMap = await this.buildRepoMap({
        ...options.repoMapOptions,
        signal: options.signal
      })
    }

    let dirtyRelPaths = options.dirtyRelPaths
    if (dirtyRelPaths === undefined && options.checkDirtyWorkspace !== false) {
      try {
        dirtyRelPaths = await this.worktrees.getDirtyTrackedAndOwnedFiles(options.signal)
      } catch (err) {
        if (err instanceof BrainError && err.code === 'NOT_INITIALIZED') {
          dirtyRelPaths = []
        } else {
          throw err
        }
      }
    }

    const decision = evaluateSwarmTriage({
      ...options,
      allTasks,
      ...(repoMap ? { repoMap } : {}),
      ...(dirtyRelPaths !== undefined ? { dirtyRelPaths } : {})
    })
    this.emit('swarmTriageEvaluated', {
      approved: decision.approved,
      mode: decision.mode,
      selectedTaskIds: decision.selectedTaskIds
    })
    return decision
  }

  async createWorktree(
    options: BrainCreateWorktreeOptions
  ): Promise<ManagedWorktreeRecord> {
    this.assertOpen()
    assertNotAborted(options.signal)

    const task = this.tasks.getTask(options.taskId)
    const ownedFiles = options.ownedFiles ?? task?.ownedFiles ?? []

    if (options.claimTask) {
      if (!task) {
        throw new BrainError('NOT_FOUND', `Task not found for worktree claim: "${options.taskId}"`)
      }
      if (task.status === 'done' || task.status === 'in_progress' || task.status === 'review') {
        throw new BrainError(
          'CONFLICT',
          `Cannot claim task "${options.taskId}" from status "${task.status}".`
        )
      }
      const ready = this.tasks.getReadyTasks().some((t) => t.id === task.id)
      if (!ready) {
        throw new BrainError(
          'CONFLICT',
          `Task "${options.taskId}" is not ready (blocked by deps or ownedFiles collision).`
        )
      }
    }

    const record = await this.worktrees.createWorktree({
      taskId: options.taskId,
      ownedFiles,
      ...(options.branchName ? { branchName: options.branchName } : {}),
      ...(options.baseRef ? { baseRef: options.baseRef } : {}),
      ...(options.provisionPolicy ? { provisionPolicy: options.provisionPolicy } : {}),
      signal: options.signal
    })

    if (options.claimTask) {
      try {
        await this.claimTask(options.taskId, {
          ...(options.worker ? { worker: options.worker } : {}),
          worktreePath: record.worktreePath,
          signal: options.signal
        })
      } catch (err) {
        await this.worktrees
          .cleanupWorktree(options.taskId, { deleteBranch: true })
          .catch(() => {})
        throw err
      }
    }

    this.emit('worktreeCreated', {
      taskId: record.taskId,
      branchName: record.branchName,
      worktreePath: record.worktreePath,
      baseCommit: record.baseCommit
    })
    return record
  }

  getWorktreeRecord(taskId: string): ManagedWorktreeRecord | undefined {
    this.assertOpen()
    return this.worktrees.getRecord(taskId)
  }

  async listWorktrees(signal?: AbortSignal): Promise<GitWorktreeEntry[]> {
    this.assertOpen()
    return this.worktrees.listWorktrees(signal)
  }

  async checkWorktreeOwnership(
    taskId: string,
    signal?: AbortSignal
  ): Promise<WorktreeDiffReport> {
    this.assertOpen()
    return this.worktrees.inspectWorktreeDiff(taskId, signal)
  }

  async getWorktreeDiff(
    taskId: string,
    signal?: AbortSignal
  ): Promise<{ diffText: string; report: WorktreeDiffReport }> {
    this.assertOpen()
    return this.worktrees.getCompactDiffText(taskId, { signal })
  }

  async runDeterministicGate(
    options: BrainDeterministicGateOptions
  ): Promise<DeterministicGateResult> {
    this.assertOpen()
    assertNotAborted(options.signal)

    const task = options.taskId ? this.tasks.getTask(options.taskId) : undefined
    const worktreeRec = options.taskId ? this.worktrees.getRecord(options.taskId) : undefined
    const worktreePath = options.worktreePath ?? worktreeRec?.worktreePath
    if (!worktreePath) {
      throw new BrainError(
        'NOT_FOUND',
        options.taskId
          ? `No worktreePath provided or registered for task "${options.taskId}".`
          : 'runDeterministicGate requires worktreePath or taskId.'
      )
    }

    const verifyCmd = options.verifyCmd ?? task?.verifyCmd
    const result = await runDeterministicGate({
      worktreePath,
      ...(options.taskId ? { taskId: options.taskId } : {}),
      ...(options.steps ? { steps: options.steps } : {}),
      ...(verifyCmd ? { verifyCmd } : {}),
      ...(worktreeRec
        ? {
            inspectDiff: () =>
              this.worktrees.inspectWorktreeDiff(worktreeRec.taskId, options.signal)
          }
        : {}),
      ...(options.enforceOwnedFiles !== undefined
        ? { enforceOwnedFiles: options.enforceOwnedFiles }
        : {}),
      ...(options.failFast !== undefined ? { failFast: options.failFast } : {}),
      ...(options.maxOutputBytes !== undefined ? { maxOutputBytes: options.maxOutputBytes } : {}),
      signal: options.signal
    })

    if (!result.passed && options.taskId && options.updateTaskOnFailure !== false) {
      const current = this.tasks.getTask(options.taskId)
      if (current && (current.status === 'in_progress' || current.status === 'review')) {
        await this.markTaskGateFailed(options.taskId, result.handoverSummary, options.signal)
      }
      await this.postBlackboardEntry(
        {
          taskId: options.taskId,
          author: 'deterministic-gate',
          kind: 'gate_failure',
          severity: 'blocker',
          title: `Deterministic gate failed for ${options.taskId}`,
          body: result.handoverSummary,
          fileRefs: result.ownershipViolations
        },
        options.signal
      )
    }

    this.emit('deterministicGateCompleted', {
      ...(result.taskId ? { taskId: result.taskId } : {}),
      worktreePath: result.worktreePath,
      passed: result.passed,
      totalDurationMs: result.totalDurationMs
    })
    return result
  }

  async postBlackboardEntry(
    input: PostBlackboardInput,
    signal?: AbortSignal
  ): Promise<BlackboardEntry> {
    this.assertOpen()
    assertNotAborted(signal)
    const seq = this.eventLog.allocateSeq()
    const entry = await this.blackboard.post(input, seq, signal)
    this.emit('blackboardUpdated', {
      entryId: entry.id,
      ...(entry.taskId ? { taskId: entry.taskId } : {}),
      kind: entry.kind,
      resolved: entry.resolved
    })
    return entry
  }

  async resolveBlackboardEntry(
    entryId: string,
    resolvedBy: string,
    resolutionNote?: string,
    signal?: AbortSignal
  ): Promise<BlackboardEntry> {
    this.assertOpen()
    const entry = await this.blackboard.resolve(entryId, resolvedBy, resolutionNote, signal)
    this.emit('blackboardUpdated', {
      entryId: entry.id,
      ...(entry.taskId ? { taskId: entry.taskId } : {}),
      kind: entry.kind,
      resolved: entry.resolved
    })
    return entry
  }

  queryBlackboard(options?: QueryBlackboardOptions): BlackboardEntry[] {
    this.assertOpen()
    return this.blackboard.query(options)
  }

  async buildReviewPacket(
    options: BrainBuildReviewPacketOptions
  ): Promise<CompactReviewPacket> {
    this.assertOpen()
    assertNotAborted(options.signal)

    const task = this.tasks.getTask(options.taskId)
    if (!task) {
      throw new BrainError('NOT_FOUND', `Task not found for review packet: "${options.taskId}"`)
    }
    const { diffText, report } = await this.worktrees.getCompactDiffText(options.taskId, {
      signal: options.signal
    })
    const entries = this.blackboard.query({ taskId: options.taskId, unresolvedOnly: true })
    return buildCompactReviewPacket({
      workspaceRoot: this.workspaceRoot,
      task,
      gateResult: options.gateResult,
      diffText,
      changedFiles: report.changedFiles,
      blackboardEntries: entries,
      ...(options.frozenContractFiles
        ? { frozenContractFiles: options.frozenContractFiles }
        : {}),
      ...(options.targetTokens !== undefined ? { targetTokens: options.targetTokens } : {}),
      signal: options.signal
    })
  }

  async runCriticArbiterReview(
    options: BrainCriticArbiterOptions
  ): Promise<CriticArbiterLoopResult> {
    this.assertOpen()
    assertNotAborted(options.signal)

    const task = this.tasks.getTask(options.taskId)
    if (!task) {
      throw new BrainError('NOT_FOUND', `Task not found for review loop: "${options.taskId}"`)
    }

    let initialGateUsed = false
    const result = await executeCriticArbiterLoop({
      workspaceRoot: this.workspaceRoot,
      task,
      blackboard: this.blackboard,
      allocateSeq: () => this.eventLog.allocateSeq(),
      getGateResult: async (sig) => {
        if (!initialGateUsed && options.gateResult) {
          initialGateUsed = true
          return options.gateResult
        }
        return this.runDeterministicGate({
          taskId: options.taskId,
          ...(options.steps ? { steps: options.steps } : {}),
          ...(options.verifyCmd ? { verifyCmd: options.verifyCmd } : {}),
          ...(options.enforceOwnedFiles !== undefined
            ? { enforceOwnedFiles: options.enforceOwnedFiles }
            : {}),
          updateTaskOnFailure: false,
          signal: sig
        })
      },
      getDiffForPacket: async (sig) => {
        const { diffText, report } = await this.worktrees.getCompactDiffText(options.taskId, {
          signal: sig
        })
        return { diffText, changedFiles: report.changedFiles }
      },
      ...(options.frozenContractFiles
        ? { frozenContractFiles: options.frozenContractFiles }
        : {}),
      ...(options.targetPacketTokens !== undefined
        ? { targetPacketTokens: options.targetPacketTokens }
        : {}),
      ...(options.maxRounds !== undefined ? { maxRounds: options.maxRounds } : {}),
      ...(options.alwaysRunArbiter !== undefined
        ? { alwaysRunArbiter: options.alwaysRunArbiter }
        : {}),
      critic: options.critic,
      ...(options.arbiter ? { arbiter: options.arbiter } : {}),
      ...(options.onRevisionRequested
        ? { onRevisionRequested: options.onRevisionRequested }
        : {}),
      signal: options.signal
    })

    for (const id of result.blackboardEntryIds) {
      const entry = this.blackboard.getEntry(id)
      if (entry) {
        this.emit('blackboardUpdated', {
          entryId: entry.id,
          ...(entry.taskId ? { taskId: entry.taskId } : {}),
          kind: entry.kind,
          resolved: entry.resolved
        })
      }
    }

    const latestTask = this.tasks.getTask(options.taskId)
    if (latestTask) {
      if (result.outcome === 'approved') {
        if (latestTask.status === 'in_progress') {
          await this.submitTaskForReview(
            options.taskId,
            result.handoverSummary,
            options.signal
          )
        }
      } else if (
        latestTask.status === 'in_progress' ||
        latestTask.status === 'review'
      ) {
        await this.markTaskGateFailed(options.taskId, result.handoverSummary, options.signal)
      }
    }

    this.emit('reviewCompleted', {
      taskId: result.taskId,
      outcome: result.outcome,
      rounds: result.rounds,
      llmCallsMade: result.llmCallsMade
    })
    return result
  }

  async mergeWorktree(
    taskId: string,
    options: BrainMergeWorktreeOptions = {}
  ): Promise<MergeWorktreeResult> {
    this.assertOpen()
    assertNotAborted(options.signal)

    const merged = await this.worktrees.mergeWorktree(taskId, options)

    if (options.updateFreshness !== false) {
      const deletedSet = new Set(merged.deletedFiles)
      for (const relPath of merged.deletedFiles) {
        await this.forgetFile(relPath, options.signal)
      }
      for (const relPath of merged.mergedFiles) {
        if (deletedSet.has(relPath)) continue
        try {
          const resolved = await resolveJailedPath(this.workspaceRoot, relPath, {
            signal: options.signal
          })
          const st = await stat(resolved.absPath).catch(() => null)
          if (st?.isFile()) {
            await this.markFileEdited(relPath, 'merge', {
              includeSymbolHash: true,
              signal: options.signal
            })
          }
        } catch (err) {
          if (err instanceof BrainError && err.code === 'ABORTED') throw err
        }
      }
    }

    if (options.recordEvent !== false) {
      await this.recordEvent(
        {
          kind: 'file_change',
          sourceEngine: options.sourceEngine ?? {
            vendor: 'elixir-brain',
            model: 'worktree-swarm'
          },
          payload: {
            taskId: merged.taskId,
            branchName: merged.branchName,
            mergeCommitSha: merged.mergeCommitSha,
            mergedFiles: merged.mergedFiles,
            deletedFiles: merged.deletedFiles
          }
        },
        options.signal
      )
    }

    if (options.completeTask !== false) {
      const task = this.tasks.getTask(taskId)
      if (task && task.status !== 'done') {
        await this.completeTask(
          taskId,
          options.handoverSummary ??
            `Merged ${merged.mergedFiles.length} file(s) from ${merged.branchName} (${merged.mergeCommitSha.slice(0, 8)}).`,
          options.signal
        )
      }
    }

    this.emit('worktreeMerged', {
      taskId: merged.taskId,
      branchName: merged.branchName,
      mergeCommitSha: merged.mergeCommitSha,
      mergedFiles: merged.mergedFiles
    })
    if (merged.cleanedUp) {
      const rec = this.worktrees.getRecord(taskId)
      if (rec) {
        this.emit('worktreeCleaned', {
          taskId: rec.taskId,
          branchName: rec.branchName,
          worktreePath: rec.worktreePath
        })
      }
    }
    return merged
  }

  async cleanupWorktree(
    taskId: string,
    options?: { deleteBranch?: boolean; signal?: AbortSignal }
  ): Promise<ManagedWorktreeRecord> {
    this.assertOpen()
    const rec = await this.worktrees.cleanupWorktree(taskId, options)
    this.emit('worktreeCleaned', {
      taskId: rec.taskId,
      branchName: rec.branchName,
      worktreePath: rec.worktreePath
    })
    return rec
  }
}
