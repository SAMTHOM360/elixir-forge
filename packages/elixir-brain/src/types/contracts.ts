export type BrainErrorCode =
  | 'ABORTED'
  | 'JAIL_VIOLATION'
  | 'NOT_INITIALIZED'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'IO_ERROR'

export class BrainError extends Error {
  readonly code: BrainErrorCode

  constructor(code: BrainErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'BrainError'
    this.code = code
  }
}

export function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const reason = signal.reason instanceof Error ? signal.reason.message : 'Operation aborted.'
    throw new BrainError('ABORTED', reason, {
      cause: signal.reason
    })
  }
}

export interface SourceEngine {
  vendor: string
  model: string
  modelFamily?: string
}

/**
 * Opaque vendor-specific metadata (e.g. Gemini thoughtSignatures).
 * Tagged with { vendor, modelFamily } so cross-vendor/cross-family switches
 * strip incompatible tokens safely without losing canonical history.
 */
export interface ProviderMetaEnvelope {
  vendor: string
  modelFamily: string
  opaque: Record<string, unknown>
}

export type UnifiedEventKind =
  | 'user'
  | 'assistant'
  | 'tool_call'
  | 'tool_result'
  | 'file_change'
  | 'decision'
  | 'compaction'

export interface UnifiedEvent {
  seq: number
  kind: UnifiedEventKind
  sourceEngine: SourceEngine
  providerMeta?: ProviderMetaEnvelope
  payload: Record<string, unknown>
  ts: string
}

export interface RecordEventInput {
  kind: UnifiedEventKind
  sourceEngine: SourceEngine
  providerMeta?: ProviderMetaEnvelope
  payload: Record<string, unknown>
  ts?: string
}

export type TemporalFactKind = 'fact' | 'decision' | 'constraint' | 'assumption'
export type FactConfidence = 'verified' | 'assumed' | 'proposed'

export interface TemporalFact {
  id: string
  kind: TemporalFactKind
  text: string
  reason: string
  confidence: FactConfidence
  validFromSeq: number
  invalidatedAtSeq?: number
  supersededBy?: string
  sourceModel: string
  tags?: string[]
  ts: string
}

export interface RecordFactInput {
  kind: TemporalFactKind
  text: string
  reason: string
  confidence?: FactConfidence
  sourceModel: string
  tags?: string[]
}

export type FileEditorKind = 'ai' | 'user' | 'merge'
export type FileFreshnessStatus = 'fresh' | 'stale' | 'deleted' | 'untracked'

export interface FileFreshnessEntry {
  relPath: string
  contentSha256: string
  symbolSha256?: string
  lastReadSeq: number
  lastEditedSeq: number
  lastEditor: FileEditorKind
  updatedAt: string
}

export interface FreshnessCheckResult {
  relPath: string
  status: FileFreshnessStatus
  diskSha256?: string
  indexedSha256?: string
  symbolSha256?: string
  lastReadSeq?: number
  lastEditedSeq?: number
  lastEditor?: FileEditorKind
}

export type TaskStatus =
  | 'pending'
  | 'ready'
  | 'in_progress'
  | 'gate_failed'
  | 'review'
  | 'done'

export interface TaskNode {
  id: string
  title: string
  deps: string[]
  status: TaskStatus
  ownedFiles: string[]
  contractRefs: string[]
  verifyCmd?: string
  worktreePath?: string
  handoverSummary?: string
}

export interface BrainSnapshotSummary {
  workspaceRoot: string
  latestSeq: number
  eventCount: number
  activeFactCount: number
  totalFactCount: number
  trackedFileCount: number
  staleFileCount: number
  deletedFileCount: number
  taskCount: number
  readyTaskCount: number
  activeWorktreeCount: number
  unresolvedBlackboardCount: number
  corruptLogLines: number
}

export interface BrainEventMap {
  initialized: BrainSnapshotSummary
  eventRecorded: UnifiedEvent
  factRecorded: TemporalFact
  factSuperseded: { oldFact: TemporalFact; newFact: TemporalFact }
  factInvalidated: TemporalFact
  fileFreshnessUpdated: FileFreshnessEntry
  repoMapBuilt: { filesIndexed: number; estimatedTokens: number; cacheHits: number }
  contextCompiled: {
    targetEngine: SourceEngine
    prefixSha256: string
    prefixTokens: number
    tailTokens: number
    totalTokens: number
    strippedTurnCount: number
  }
  taskCreated: TaskNode
  taskUpdated: TaskNode
  swarmTriageEvaluated: {
    approved: boolean
    mode: 'parallel' | 'sequential'
    selectedTaskIds: string[]
  }
  worktreeCreated: {
    taskId: string
    branchName: string
    worktreePath: string
    baseCommit: string
  }
  worktreeMerged: {
    taskId: string
    branchName: string
    mergeCommitSha: string
    mergedFiles: string[]
  }
  worktreeCleaned: {
    taskId: string
    branchName: string
    worktreePath: string
  }
  deterministicGateCompleted: {
    taskId?: string
    worktreePath: string
    passed: boolean
    totalDurationMs: number
  }
  blackboardUpdated: {
    entryId: string
    taskId?: string
    kind: string
    resolved: boolean
  }
  reviewCompleted: {
    taskId: string
    outcome: string
    rounds: number
    llmCallsMade: number
  }
  corruptLineSkipped: { file: string; lineNumber: number; error: string }
}
