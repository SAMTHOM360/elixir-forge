#!/usr/bin/env node
import { realpathSync } from 'node:fs'
import path from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import { fileURLToPath } from 'node:url'
import { ElixirBrain } from '../brain.js'
import type { CompileContextOptions } from '../compiler/context-compiler.js'
import { formatVendorPayload, type VendorAdapterTarget } from '../compiler/vendor-adapters.js'
import type { BlackboardEntryKind, BlackboardSeverity } from '../swarm/blackboard.js'
import type { GateCommandSpec } from '../swarm/deterministic-gate.js'
import type { ProvisionMode, WorktreeMergeStrategy, WorktreeProvisionPolicy } from '../swarm/worktree-manager.js'
import {
  assertNotAborted,
  BrainError,
  type FactConfidence,
  type FileEditorKind,
  type ProviderMetaEnvelope,
  type SourceEngine,
  type TaskStatus,
  type TemporalFactKind,
  type UnifiedEventKind
} from '../types/contracts.js'

const SERVER_NAME = 'elixir-brain-mcp'
const SERVER_VERSION = '0.1.0'
const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const
const DEFAULT_PROTOCOL_VERSION = '2025-03-26'

export interface JsonRpcRequest {
  jsonrpc: '2.0'
  id?: string | number | null
  method: string
  params?: unknown
}

export interface JsonRpcSuccessResponse {
  jsonrpc: '2.0'
  id: string | number | null
  result: unknown
}

export interface JsonRpcErrorResponse {
  jsonrpc: '2.0'
  id: string | number | null
  error: {
    code: number
    message: string
    data?: unknown
  }
}

export type JsonRpcResponse = JsonRpcSuccessResponse | JsonRpcErrorResponse

export interface McpToolDefinition {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: {
    readOnlyHint?: boolean
    destructiveHint?: boolean
    idempotentHint?: boolean
  }
}

export const MCP_TOOL_DEFINITIONS: McpToolDefinition[] = [
  {
    name: 'brain_status',
    description:
      'Get deterministic ElixirBrain workspace status (latest seq, event count, active facts, freshness stale/deleted counts, task DAG counts).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'brain_record_event',
    description: 'Append a canonical event with sourceEngine metadata to the monotonic event log.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['user', 'assistant', 'tool_call', 'tool_result', 'file_change', 'decision', 'compaction']
        },
        sourceEngine: {
          type: 'object',
          properties: {
            vendor: { type: 'string' },
            model: { type: 'string' },
            modelFamily: { type: 'string' }
          },
          required: ['vendor', 'model']
        },
        providerMeta: {
          type: 'object',
          properties: {
            vendor: { type: 'string' },
            modelFamily: { type: 'string' },
            opaque: { type: 'object' }
          },
          required: ['vendor', 'modelFamily', 'opaque']
        },
        payload: { type: 'object' },
        ts: { type: 'string' }
      },
      required: ['kind', 'sourceEngine', 'payload']
    }
  },
  {
    name: 'brain_record_fact',
    description:
      'Record a bi-temporal fact, decision, constraint, or assumption and scan active facts for potential conflicts.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['fact', 'decision', 'constraint', 'assumption'] },
        text: { type: 'string' },
        reason: { type: 'string' },
        confidence: { type: 'string', enum: ['verified', 'assumed', 'proposed'] },
        sourceModel: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        checkConflicts: { type: 'boolean', default: true }
      },
      required: ['kind', 'text', 'reason', 'sourceModel']
    }
  },
  {
    name: 'brain_supersede_fact',
    description: 'Supersede an existing active bi-temporal fact/decision with a replacement fact.',
    inputSchema: {
      type: 'object',
      properties: {
        targetId: { type: 'string' },
        kind: { type: 'string', enum: ['fact', 'decision', 'constraint', 'assumption'] },
        text: { type: 'string' },
        reason: { type: 'string' },
        confidence: { type: 'string', enum: ['verified', 'assumed', 'proposed'] },
        sourceModel: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } }
      },
      required: ['targetId', 'kind', 'text', 'reason', 'sourceModel']
    }
  },
  {
    name: 'brain_invalidate_fact',
    description: 'Invalidate an active bi-temporal fact/decision without replacing it.',
    inputSchema: {
      type: 'object',
      properties: {
        targetId: { type: 'string' },
        reason: { type: 'string' }
      },
      required: ['targetId', 'reason']
    }
  },
  {
    name: 'brain_query_facts',
    description:
      'Query active or historical bi-temporal facts, inspect supersede lineage, or scan for potential conflicts.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['fact', 'decision', 'constraint', 'assumption'] },
        confidence: { type: 'string', enum: ['verified', 'assumed', 'proposed'] },
        tag: { type: 'string' },
        asOfSeq: { type: 'integer' },
        historyForId: { type: 'string' },
        conflictCandidateText: { type: 'string' },
        conflictCandidateTags: { type: 'array', items: { type: 'string' } }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'brain_check_freshness',
    description: 'Verify live SHA-256 disk freshness for one tracked file or all tracked files.',
    inputSchema: {
      type: 'object',
      properties: {
        relPath: { type: 'string' },
        staleOnly: { type: 'boolean', default: false }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'brain_mark_file',
    description: 'Update SHA-256 freshness index when a workspace file is read, edited, or deleted.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['read', 'edited', 'forget'] },
        relPath: { type: 'string' },
        editor: { type: 'string', enum: ['ai', 'user', 'merge'] },
        includeSymbolHash: { type: 'boolean', default: false },
        symbolSha256: { type: 'string' }
      },
      required: ['action', 'relPath']
    }
  },
  {
    name: 'brain_repomap',
    description:
      'Build a deterministic reference-ranked WASM AST RepoMap with zero LLM calls and strict token budget.',
    inputSchema: {
      type: 'object',
      properties: {
        targetTokens: { type: 'integer', minimum: 64 },
        maxFiles: { type: 'integer', minimum: 1 },
        maxFileBytes: { type: 'integer', minimum: 1024 },
        focusRelPaths: { type: 'array', items: { type: 'string' } },
        includeRankedFiles: { type: 'boolean', default: false }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'brain_task_create',
    description: 'Create a task node in the Beads-style dependency Task DAG with ownedFiles[] isolation.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        deps: { type: 'array', items: { type: 'string' } },
        ownedFiles: { type: 'array', items: { type: 'string' } },
        contractRefs: { type: 'array', items: { type: 'string' } },
        verifyCmd: { type: 'string' }
      },
      required: ['title']
    }
  },
  {
    name: 'brain_task_list',
    description: 'List Task DAG nodes optionally filtered by status or readiness (deps done & no ownedFiles collision).',
    inputSchema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['pending', 'ready', 'in_progress', 'gate_failed', 'review', 'done']
        },
        readyOnly: { type: 'boolean', default: false }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'brain_task_get',
    description: 'Retrieve a single Task DAG node by taskId.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string' }
      },
      required: ['taskId']
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'brain_task_update_deps',
    description: 'Update dependencies on an unfinished Task DAG node with cycle & missing-dep validation.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
        deps: { type: 'array', items: { type: 'string' } }
      },
      required: ['taskId', 'deps']
    }
  },
  {
    name: 'brain_task_claim',
    description: 'Claim a ready Task DAG node for execution after validating deps and ownedFiles[] exclusivity.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
        worker: { type: 'string' },
        worktreePath: { type: 'string' }
      },
      required: ['taskId']
    }
  },
  {
    name: 'brain_task_gate_failed',
    description: 'Record a deterministic gate failure and handover summary on an in_progress/review task.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
        handoverSummary: { type: 'string' }
      },
      required: ['taskId', 'handoverSummary']
    }
  },
  {
    name: 'brain_task_submit_review',
    description: 'Move an in_progress task into review state with a handover summary.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
        handoverSummary: { type: 'string' }
      },
      required: ['taskId', 'handoverSummary']
    }
  },
  {
    name: 'brain_task_complete',
    description: 'Mark a task done and recompute readiness for downstream dependent tasks.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
        handoverSummary: { type: 'string' }
      },
      required: ['taskId']
    }
  },
  {
    name: 'brain_compile_context',
    description:
      'Compile cache-aware [Immutable Cache Prefix] + [Volatile Tail] context with strict token budgeting and optional cross-vendor payload formatting.',
    inputSchema: {
      type: 'object',
      properties: {
        targetEngine: {
          type: 'object',
          properties: {
            vendor: { type: 'string' },
            model: { type: 'string' },
            modelFamily: { type: 'string' }
          },
          required: ['vendor', 'model']
        },
        vendorFormat: { type: 'string', enum: ['raw', 'gemini', 'claude', 'openai'] },
        systemContract: { type: 'string' },
        taskId: { type: 'string' },
        frozenContractFiles: { type: 'array', items: { type: 'string' } },
        includeRepoMap: { type: 'boolean', default: true },
        includeStaleAlerts: { type: 'boolean', default: true },
        includeReadyTasks: { type: 'boolean', default: true },
        totalTokenBudget: { type: 'integer', minimum: 1 },
        prefixTokenBudget: { type: 'integer', minimum: 0 },
        tailTokenBudget: { type: 'integer', minimum: 0 },
        maxRecentTurns: { type: 'integer', minimum: 0 },
        maxActiveFacts: { type: 'integer', minimum: 0 },
        fromSeq: { type: 'integer' },
        asOfSeq: { type: 'integer' },
        repoMapTargetTokens: { type: 'integer', minimum: 64 },
        focusRelPaths: { type: 'array', items: { type: 'string' } }
      },
      required: ['targetEngine']
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'brain_swarm_triage',
    description:
      'Evaluate deterministic complexity and AST/DAG coupling guard (0 LLM calls) to decide parallel worktree swarm vs sequential execution.',
    inputSchema: {
      type: 'object',
      properties: {
        taskIds: { type: 'array', items: { type: 'string' } },
        includeAstCoupling: { type: 'boolean', default: true },
        minParallelTasks: { type: 'integer', minimum: 2 },
        maxParallelWorkers: { type: 'integer', minimum: 1 },
        maxCrossTaskEdges: { type: 'integer', minimum: 0 },
        maxCouplingScore: { type: 'number', minimum: 0, maximum: 1 },
        minParallelismRatio: { type: 'number', minimum: 0, maximum: 1 },
        strict: { type: 'boolean' }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'brain_worktree_create',
    description:
      'Create an isolated git worktree for a task with .env/lockfile/dependency provisioning and optional DAG claim.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
        ownedFiles: { type: 'array', items: { type: 'string' } },
        branchName: { type: 'string' },
        baseRef: { type: 'string' },
        claimTask: { type: 'boolean', default: false },
        worker: { type: 'string' },
        envFiles: { type: 'string', enum: ['copy', 'symlink', 'auto', 'skip'] },
        lockfiles: { type: 'string', enum: ['copy', 'symlink', 'auto', 'skip'] },
        dependencyDirs: { type: 'string', enum: ['copy', 'symlink', 'auto', 'skip'] },
        extraUntrackedPaths: { type: 'array', items: { type: 'string' } }
      },
      required: ['taskId']
    }
  },
  {
    name: 'brain_worktree_list',
    description: 'List active and registered git worktrees with swarm task metadata.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'brain_worktree_check_diff',
    description: 'Inspect git diff inside a task worktree and enforce ownedFiles[] boundaries (0 LLM calls).',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string' }
      },
      required: ['taskId']
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'brain_worktree_merge',
    description:
      'Verify ownedFiles[], merge a task worktree back into base branch, update SHA-256 freshness, and complete the DAG task.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
        strategy: { type: 'string', enum: ['no-ff', 'ff-only', 'squash'] },
        autoCommitDirty: { type: 'boolean', default: true },
        commitMessage: { type: 'string' },
        cleanup: { type: 'boolean', default: true },
        completeTask: { type: 'boolean', default: true },
        handoverSummary: { type: 'string' }
      },
      required: ['taskId']
    }
  },
  {
    name: 'brain_worktree_cleanup',
    description: 'Safely remove a task worktree (unlinking junctions/symlinks first) and optionally delete its branch.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
        deleteBranch: { type: 'boolean', default: true }
      },
      required: ['taskId']
    }
  },
  {
    name: 'brain_deterministic_gate',
    description:
      'Run typecheck/lint/test commands and ownedFiles[] diff enforcement inside an isolated worktree with 0 LLM calls.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
        worktreePath: { type: 'string' },
        verifyCmd: { type: 'string' },
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              command: { type: 'string' },
              args: { type: 'array', items: { type: 'string' } },
              timeoutMs: { type: 'integer', minimum: 100 }
            },
            required: ['name', 'command']
          }
        },
        enforceOwnedFiles: { type: 'boolean', default: true },
        failFast: { type: 'boolean', default: true },
        updateTaskOnFailure: { type: 'boolean', default: true }
      }
    }
  },
  {
    name: 'brain_blackboard_post',
    description: 'Post a finding, decision, contract note, critic review, or arbiter ruling to the Swarm Blackboard.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
        author: { type: 'string' },
        kind: {
          type: 'string',
          enum: ['finding', 'decision', 'contract_note', 'gate_failure', 'critic_review', 'arbiter_ruling', 'handover']
        },
        severity: { type: 'string', enum: ['info', 'warning', 'blocker'] },
        title: { type: 'string' },
        body: { type: 'string' },
        fileRefs: { type: 'array', items: { type: 'string' } }
      },
      required: ['author', 'kind', 'title', 'body']
    }
  },
  {
    name: 'brain_blackboard_query',
    description: 'Query shared Swarm Blackboard findings, decisions, and review rulings.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
        kind: {
          type: 'string',
          enum: ['finding', 'decision', 'contract_note', 'gate_failure', 'critic_review', 'arbiter_ruling', 'handover']
        },
        unresolvedOnly: { type: 'boolean', default: false },
        limit: { type: 'integer', minimum: 0 }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'brain_blackboard_resolve',
    description: 'Mark an open Swarm Blackboard finding or blocker as resolved.',
    inputSchema: {
      type: 'object',
      properties: {
        entryId: { type: 'string' },
        resolvedBy: { type: 'string' },
        resolutionNote: { type: 'string' }
      },
      required: ['entryId', 'resolvedBy']
    }
  },
  {
    name: 'brain_review_packet',
    description:
      'Run/verify the 0-LLM deterministic gate and compile a compact ~2K-4K token diff-only review packet for Critic/Arbiter.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
        verifyCmd: { type: 'string' },
        frozenContractFiles: { type: 'array', items: { type: 'string' } },
        targetTokens: { type: 'integer', minimum: 512 }
      },
      required: ['taskId']
    }
  }
]

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val)
}

function requireString(obj: Record<string, unknown>, key: string): string {
  const val = obj[key]
  if (typeof val !== 'string' || !val.trim()) {
    throw new BrainError('VALIDATION_ERROR', `Parameter "${key}" must be a non-empty string.`)
  }
  return val
}

function optionalString(obj: Record<string, unknown>, key: string): string | undefined {
  const val = obj[key]
  if (val === undefined) return undefined
  if (typeof val !== 'string') {
    throw new BrainError('VALIDATION_ERROR', `Parameter "${key}" must be a string.`)
  }
  return val
}

function optionalStringArray(obj: Record<string, unknown>, key: string): string[] | undefined {
  const val = obj[key]
  if (val === undefined) return undefined
  if (!Array.isArray(val) || val.some((item) => typeof item !== 'string')) {
    throw new BrainError('VALIDATION_ERROR', `Parameter "${key}" must be an array of strings.`)
  }
  return val as string[]
}

function optionalNumber(obj: Record<string, unknown>, key: string): number | undefined {
  const val = obj[key]
  if (val === undefined) return undefined
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new BrainError('VALIDATION_ERROR', `Parameter "${key}" must be a finite number.`)
  }
  return val
}

function optionalInt(obj: Record<string, unknown>, key: string): number | undefined {
  const val = obj[key]
  if (val === undefined) return undefined
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new BrainError('VALIDATION_ERROR', `Parameter "${key}" must be a finite number.`)
  }
  return Math.floor(val)
}

function optionalBoolean(obj: Record<string, unknown>, key: string): boolean | undefined {
  const val = obj[key]
  if (val === undefined) return undefined
  if (typeof val !== 'boolean') {
    throw new BrainError('VALIDATION_ERROR', `Parameter "${key}" must be a boolean.`)
  }
  return val
}

function parseSourceEngine(val: unknown, fieldName = 'sourceEngine'): SourceEngine {
  if (!isPlainObject(val)) {
    throw new BrainError('VALIDATION_ERROR', `Parameter "${fieldName}" must be an object.`)
  }
  const vendor = requireString(val, 'vendor')
  const model = requireString(val, 'model')
  const modelFamily = optionalString(val, 'modelFamily')
  return {
    vendor,
    model,
    ...(modelFamily?.trim() ? { modelFamily: modelFamily.trim() } : {})
  }
}

function parseEnum<T extends string>(
  raw: string,
  allowed: readonly T[],
  fieldName: string
): T {
  if ((allowed as readonly string[]).includes(raw)) {
    return raw as T
  }
  throw new BrainError(
    'VALIDATION_ERROR',
    `Invalid "${fieldName}": "${raw}". Expected one of: ${allowed.join(', ')}.`
  )
}

function requestIdKey(id: string | number | null): string {
  return `${typeof id}:${String(id)}`
}

export interface McpServerOptions {
  brain: ElixirBrain
  input: Readable
  output: Writable
  stderr?: Writable
}

export class ElixirBrainMcpServer {
  private readonly brain: ElixirBrain
  private readonly input: Readable
  private readonly output: Writable
  private readonly stderr?: Writable
  private readonly activeRequests = new Map<string, AbortController>()
  private readonly inFlightPromises = new Set<Promise<void>>()
  private requestChain: Promise<void> = Promise.resolve()
  private writeChain: Promise<void> = Promise.resolve()
  private openPromise: Promise<void> | null = null
  private started = false
  private stopped = false
  private buffer = ''
  private readonly decoder = new StringDecoder('utf8')
  private runResolve?: () => void
  private inputEnded = false
  private detachInputListeners?: () => void

  constructor(options: McpServerOptions) {
    this.brain = options.brain
    this.input = options.input
    this.output = options.output
    this.stderr = options.stderr
  }

  private async ensureOpen(signal?: AbortSignal): Promise<void> {
    assertNotAborted(signal)
    if (this.brain.isOpen()) return
    if (!this.openPromise) {
      this.openPromise = this.brain
        .open()
        .then(() => undefined)
        .finally(() => {
          this.openPromise = null
        })
    }
    await this.openPromise
    assertNotAborted(signal)
  }

  private writeFrame(msg: JsonRpcResponse): Promise<void> {
    const line = `${JSON.stringify(msg)}\n`
    this.writeChain = this.writeChain.then(
      () =>
        new Promise<void>((resolve, reject) => {
          if (this.output.destroyed || this.output.writableEnded) {
            resolve()
            return
          }
          this.output.write(line, 'utf8', (err) => {
            if (err) reject(err)
            else resolve()
          })
        })
    )
    return this.writeChain.catch((err) => {
      this.logError(`Failed to write MCP frame: ${err instanceof Error ? err.message : String(err)}`)
    })
  }

  private logError(message: string): void {
    if (this.stderr && !this.stderr.destroyed && !this.stderr.writableEnded) {
      this.stderr.write(`[${SERVER_NAME}] ${message}\n`, 'utf8')
    }
  }

  private maybeFinish(): void {
    if ((this.stopped || this.inputEnded) && this.inFlightPromises.size === 0) {
      this.runResolve?.()
      this.runResolve = undefined
    }
  }

  private trackLineProcessing(rawLine: string): void {
    const line = rawLine.replace(/\r$/, '').trim()
    if (!line) return

    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch (err) {
      const parseErrTask = this.enqueueRequestTask(async () => {
        await this.writeFrame({
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32700,
            message: `Parse error: ${err instanceof Error ? err.message : 'Invalid JSON'}`
          }
        })
      })
      this.trackPromise(parseErrTask)
      return
    }

    // Dispatch notifications immediately so notifications/cancelled can abort active or queued requests.
    if (
      isPlainObject(parsed) &&
      parsed.jsonrpc === '2.0' &&
      typeof parsed.method === 'string' &&
      parsed.id === undefined
    ) {
      const notifTask = this.handleMessage(parsed).then(() => undefined)
      this.trackPromise(notifTask)
      return
    }

    let preRegisteredAc: AbortController | undefined
    let preRegisteredKey: string | undefined
    if (
      isPlainObject(parsed) &&
      parsed.jsonrpc === '2.0' &&
      typeof parsed.method === 'string' &&
      (typeof parsed.id === 'string' || typeof parsed.id === 'number')
    ) {
      preRegisteredAc = new AbortController()
      preRegisteredKey = requestIdKey(parsed.id)
      this.activeRequests.set(preRegisteredKey, preRegisteredAc)
    }

    const reqTask = this.enqueueRequestTask(async () => {
      const response = await this.handleMessage(parsed, preRegisteredAc)
      if (response) {
        await this.writeFrame(response)
      }
    })
    this.trackPromise(reqTask)
  }

  private trackPromise(task: Promise<void>): void {
    const tracked = task.finally(() => {
      this.inFlightPromises.delete(tracked)
      this.maybeFinish()
    })
    this.inFlightPromises.add(tracked)
  }

  private enqueueRequestTask(fn: () => Promise<void>): Promise<void> {
    const next = this.requestChain.then(fn, fn)
    this.requestChain = next
    return next
  }

  async handleMessage(
    rawMsg: unknown,
    existingController?: AbortController
  ): Promise<JsonRpcResponse | null> {
    if (!isPlainObject(rawMsg) || rawMsg.jsonrpc !== '2.0' || typeof rawMsg.method !== 'string') {
      const rawId =
        isPlainObject(rawMsg) && (typeof rawMsg.id === 'string' || typeof rawMsg.id === 'number')
          ? rawMsg.id
          : null
      return {
        jsonrpc: '2.0',
        id: rawId,
        error: {
          code: -32600,
          message: 'Invalid Request: expected JSON-RPC 2.0 object with string method.'
        }
      }
    }

    const method = rawMsg.method
    const hasId = rawMsg.id !== undefined
    const id = hasId ? (rawMsg.id as string | number | null) : null
    const params = rawMsg.params

    if (hasId && id !== null && typeof id !== 'string' && typeof id !== 'number') {
      return {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32600,
          message: 'Invalid Request: id must be string, number, or null.'
        }
      }
    }

    // JSON-RPC notifications (no id) never return a response.
    if (!hasId) {
      if (method === 'notifications/cancelled' || method === '$/cancelRequest') {
        const cancelId =
          isPlainObject(params) && (typeof params.requestId === 'string' || typeof params.requestId === 'number')
            ? params.requestId
            : isPlainObject(params) && (typeof params.id === 'string' || typeof params.id === 'number')
              ? params.id
              : undefined
        if (cancelId !== undefined) {
          const ac = this.activeRequests.get(requestIdKey(cancelId))
          const reason = isPlainObject(params) && typeof params.reason === 'string' ? params.reason : 'Cancelled by client'
          ac?.abort(new Error(reason))
        }
      }
      return null
    }

    const ac = existingController ?? new AbortController()
    const idKey = requestIdKey(id)
    if (!existingController) {
      this.activeRequests.set(idKey, ac)
    }

    try {
      assertNotAborted(ac.signal)
      if (method === 'initialize') {
        await this.ensureOpen(ac.signal)
        const clientProto =
          isPlainObject(params) && typeof params.protocolVersion === 'string'
            ? params.protocolVersion
            : undefined
        const protocolVersion =
          clientProto && (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(clientProto)
            ? clientProto
            : DEFAULT_PROTOCOL_VERSION
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion,
            capabilities: {
              tools: { listChanged: false }
            },
            serverInfo: {
              name: SERVER_NAME,
              version: SERVER_VERSION
            },
            instructions:
              'ElixirBrain pure-TS/WASM cognitive server: bi-temporal ledger, SHA-256 freshness, WASM AST RepoMap, Beads Task DAG, and cache-aware context compiler.'
          }
        }
      }

      if (method === 'ping') {
        return { jsonrpc: '2.0', id, result: {} }
      }

      if (method === 'shutdown') {
        return { jsonrpc: '2.0', id, result: {} }
      }

      if (method === 'tools/list') {
        return {
          jsonrpc: '2.0',
          id,
          result: { tools: MCP_TOOL_DEFINITIONS }
        }
      }

      if (method === 'tools/call') {
        if (!isPlainObject(params) || typeof params.name !== 'string' || !params.name.trim()) {
          return {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32602,
              message: 'Invalid params: tools/call requires a non-empty tool name.'
            }
          }
        }
        const toolName = params.name.trim()
        if (
          params.arguments !== undefined &&
          !isPlainObject(params.arguments)
        ) {
          return {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32602,
              message: 'Invalid params: tool arguments must be a JSON object.'
            }
          }
        }
        const toolExists = MCP_TOOL_DEFINITIONS.some((t) => t.name === toolName)
        if (!toolExists) {
          return {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32602,
              message: `Unknown tool: "${toolName}"`
            }
          }
        }

        const toolResult = await this.executeTool(
          toolName,
          (params.arguments as Record<string, unknown> | undefined) ?? {},
          ac.signal
        )
        return { jsonrpc: '2.0', id, result: toolResult }
      }

      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32601,
          message: `Method not found: "${method}"`
        }
      }
    } catch (err) {
      if (err instanceof BrainError && err.code === 'ABORTED') {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32800,
            message: err.message
          }
        }
      }
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : 'Internal server error'
        }
      }
    } finally {
      this.activeRequests.delete(idKey)
    }
  }

  private async executeTool(
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal
  ): Promise<Record<string, unknown>> {
    try {
      await this.ensureOpen(signal)
      const data = await this.dispatchTool(name, args, signal)
      const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2)
      return {
        content: [{ type: 'text', text }],
        ...(isPlainObject(data) ? { structuredContent: data } : {}),
        isError: false
      }
    } catch (err) {
      if (err instanceof BrainError && err.code === 'ABORTED') {
        throw err
      }
      const code = err instanceof BrainError ? err.code : 'INTERNAL_ERROR'
      const message = err instanceof Error ? err.message : String(err)
      const errorPayload = { error: { code, message } }
      return {
        content: [{ type: 'text', text: JSON.stringify(errorPayload, null, 2) }],
        structuredContent: errorPayload,
        isError: true
      }
    }
  }

  private async dispatchTool(
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal
  ): Promise<unknown> {
    switch (name) {
      case 'brain_status': {
        return this.brain.getSummary(signal)
      }

      case 'brain_record_event': {
        const kind = parseEnum<UnifiedEventKind>(
          requireString(args, 'kind'),
          ['user', 'assistant', 'tool_call', 'tool_result', 'file_change', 'decision', 'compaction'],
          'kind'
        )
        const sourceEngine = parseSourceEngine(args.sourceEngine, 'sourceEngine')
        if (!isPlainObject(args.payload)) {
          throw new BrainError('VALIDATION_ERROR', 'Parameter "payload" must be an object.')
        }
        let providerMeta: ProviderMetaEnvelope | undefined
        if (args.providerMeta !== undefined) {
          if (!isPlainObject(args.providerMeta) || !isPlainObject(args.providerMeta.opaque)) {
            throw new BrainError(
              'VALIDATION_ERROR',
              'Parameter "providerMeta" must be an object with vendor, modelFamily, and opaque.'
            )
          }
          providerMeta = {
            vendor: requireString(args.providerMeta, 'vendor'),
            modelFamily: requireString(args.providerMeta, 'modelFamily'),
            opaque: args.providerMeta.opaque
          }
        }
        const ts = optionalString(args, 'ts')
        const event = await this.brain.recordEvent(
          {
            kind,
            sourceEngine,
            payload: args.payload,
            ...(providerMeta ? { providerMeta } : {}),
            ...(ts ? { ts } : {})
          },
          signal
        )
        return { event }
      }

      case 'brain_record_fact': {
        const kind = parseEnum<TemporalFactKind>(
          requireString(args, 'kind'),
          ['fact', 'decision', 'constraint', 'assumption'],
          'kind'
        )
        const text = requireString(args, 'text')
        const reason = requireString(args, 'reason')
        const sourceModel = requireString(args, 'sourceModel')
        const rawConf = optionalString(args, 'confidence')
        const confidence = rawConf
          ? parseEnum<FactConfidence>(rawConf, ['verified', 'assumed', 'proposed'], 'confidence')
          : undefined
        const tags = optionalStringArray(args, 'tags')
        const checkConflicts = optionalBoolean(args, 'checkConflicts') ?? true
        const potentialConflicts = checkConflicts
          ? this.brain.findPotentialConflicts(text, tags)
          : []
        const fact = await this.brain.recordFact(
          {
            kind,
            text,
            reason,
            sourceModel,
            ...(confidence ? { confidence } : {}),
            ...(tags ? { tags } : {})
          },
          signal
        )
        return { fact, potentialConflicts }
      }

      case 'brain_supersede_fact': {
        const targetId = requireString(args, 'targetId')
        const kind = parseEnum<TemporalFactKind>(
          requireString(args, 'kind'),
          ['fact', 'decision', 'constraint', 'assumption'],
          'kind'
        )
        const text = requireString(args, 'text')
        const reason = requireString(args, 'reason')
        const sourceModel = requireString(args, 'sourceModel')
        const rawConf = optionalString(args, 'confidence')
        const confidence = rawConf
          ? parseEnum<FactConfidence>(rawConf, ['verified', 'assumed', 'proposed'], 'confidence')
          : undefined
        const tags = optionalStringArray(args, 'tags')
        return this.brain.supersedeFact(
          targetId,
          {
            kind,
            text,
            reason,
            sourceModel,
            ...(confidence ? { confidence } : {}),
            ...(tags ? { tags } : {})
          },
          signal
        )
      }

      case 'brain_invalidate_fact': {
        const targetId = requireString(args, 'targetId')
        const reason = requireString(args, 'reason')
        const fact = await this.brain.invalidateFact(targetId, reason, signal)
        return { fact }
      }

      case 'brain_query_facts': {
        const historyForId = optionalString(args, 'historyForId')
        if (historyForId) {
          return { history: this.brain.getFactHistory(historyForId) }
        }
        const conflictCandidateText = optionalString(args, 'conflictCandidateText')
        if (conflictCandidateText) {
          const tags = optionalStringArray(args, 'conflictCandidateTags')
          return { conflicts: this.brain.findPotentialConflicts(conflictCandidateText, tags) }
        }
        const rawKind = optionalString(args, 'kind')
        const kind = rawKind
          ? parseEnum<TemporalFactKind>(
              rawKind,
              ['fact', 'decision', 'constraint', 'assumption'],
              'kind'
            )
          : undefined
        const rawConf = optionalString(args, 'confidence')
        const confidence = rawConf
          ? parseEnum<FactConfidence>(rawConf, ['verified', 'assumed', 'proposed'], 'confidence')
          : undefined
        const tag = optionalString(args, 'tag')
        const asOfSeq = optionalInt(args, 'asOfSeq')
        const facts = this.brain.getActiveFacts({
          ...(kind ? { kind } : {}),
          ...(confidence ? { confidence } : {}),
          ...(tag ? { tag } : {}),
          ...(asOfSeq !== undefined ? { asOfSeq } : {})
        })
        return { facts }
      }

      case 'brain_check_freshness': {
        const relPath = optionalString(args, 'relPath')
        if (relPath !== undefined) {
          return this.brain.checkFileFreshness(relPath, signal)
        }
        const staleOnly = optionalBoolean(args, 'staleOnly') ?? false
        const results = staleOnly
          ? await this.brain.getStaleAlerts(signal)
          : await this.brain.checkAllFreshness(signal)
        return {
          staleCount: results.filter((r) => r.status === 'stale').length,
          deletedCount: results.filter((r) => r.status === 'deleted').length,
          freshCount: results.filter((r) => r.status === 'fresh').length,
          results
        }
      }

      case 'brain_mark_file': {
        const action = parseEnum<'read' | 'edited' | 'forget'>(
          requireString(args, 'action'),
          ['read', 'edited', 'forget'],
          'action'
        )
        const relPath = requireString(args, 'relPath')
        if (action === 'forget') {
          const forgotten = await this.brain.forgetFile(relPath, signal)
          return { relPath, forgotten }
        }
        const includeSymbolHash = optionalBoolean(args, 'includeSymbolHash') ?? false
        const symbolSha256 = optionalString(args, 'symbolSha256')
        if (action === 'read') {
          const entry = await this.brain.markFileRead(relPath, {
            includeSymbolHash,
            ...(symbolSha256 ? { symbolSha256 } : {}),
            signal
          })
          return { entry }
        }
        const rawEditor = optionalString(args, 'editor') ?? 'ai'
        const editor = parseEnum<FileEditorKind>(rawEditor, ['ai', 'user', 'merge'], 'editor')
        const entry = await this.brain.markFileEdited(relPath, editor, {
          includeSymbolHash,
          ...(symbolSha256 ? { symbolSha256 } : {}),
          signal
        })
        return { entry }
      }

      case 'brain_repomap': {
        const targetTokens = optionalInt(args, 'targetTokens')
        const maxFiles = optionalInt(args, 'maxFiles')
        const maxFileBytes = optionalInt(args, 'maxFileBytes')
        const focusRelPaths = optionalStringArray(args, 'focusRelPaths')
        const includeRankedFiles = optionalBoolean(args, 'includeRankedFiles') ?? false
        const res = await this.brain.buildRepoMap({
          ...(targetTokens !== undefined ? { targetTokens } : {}),
          ...(maxFiles !== undefined ? { maxFiles } : {}),
          ...(maxFileBytes !== undefined ? { maxFileBytes } : {}),
          ...(focusRelPaths ? { focusRelPaths } : {}),
          signal
        })
        return {
          markdown: res.markdown,
          estimatedTokens: res.estimatedTokens,
          targetTokens: res.targetTokens,
          filesIndexed: res.filesIndexed,
          filesSkipped: res.filesSkipped,
          cacheHits: res.cacheHits,
          ...(includeRankedFiles
            ? {
                rankedFiles: res.rankedFiles.map((rf) => ({
                  relPath: rf.file.relPath,
                  language: rf.file.language,
                  score: rf.score,
                  inWeight: rf.inWeight,
                  symbolSha256: rf.file.symbolSha256,
                  symbolCount: rf.file.symbols.length
                }))
              }
            : {})
        }
      }

      case 'brain_task_create': {
        const id = optionalString(args, 'id')
        const title = requireString(args, 'title')
        const deps = optionalStringArray(args, 'deps')
        const ownedFiles = optionalStringArray(args, 'ownedFiles')
        const contractRefs = optionalStringArray(args, 'contractRefs')
        const verifyCmd = optionalString(args, 'verifyCmd')
        const task = await this.brain.createTask(
          {
            ...(id ? { id } : {}),
            title,
            ...(deps ? { deps } : {}),
            ...(ownedFiles ? { ownedFiles } : {}),
            ...(contractRefs ? { contractRefs } : {}),
            ...(verifyCmd ? { verifyCmd } : {})
          },
          signal
        )
        return { task }
      }

      case 'brain_task_list': {
        const readyOnly = optionalBoolean(args, 'readyOnly') ?? false
        if (readyOnly) {
          return { tasks: this.brain.getReadyTasks() }
        }
        const rawStatus = optionalString(args, 'status')
        const status = rawStatus
          ? parseEnum<TaskStatus>(
              rawStatus,
              ['pending', 'ready', 'in_progress', 'gate_failed', 'review', 'done'],
              'status'
            )
          : undefined
        return { tasks: this.brain.listTasks(status) }
      }

      case 'brain_task_get': {
        const taskId = requireString(args, 'taskId')
        const task = this.brain.getTask(taskId)
        if (!task) {
          throw new BrainError('NOT_FOUND', `Task not found: "${taskId}"`) 
        }
        return { task }
      }

      case 'brain_task_update_deps': {
        const taskId = requireString(args, 'taskId')
        const deps = optionalStringArray(args, 'deps')
        if (!deps) {
          throw new BrainError('VALIDATION_ERROR', 'Parameter "deps" must be an array of strings.')
        }
        const task = await this.brain.updateTaskDeps(taskId, deps, signal)
        return { task }
      }

      case 'brain_task_claim': {
        const taskId = requireString(args, 'taskId')
        const worker = optionalString(args, 'worker')
        const worktreePath = optionalString(args, 'worktreePath')
        const task = await this.brain.claimTask(taskId, {
          ...(worker ? { worker } : {}),
          ...(worktreePath ? { worktreePath } : {}),
          signal
        })
        return { task }
      }

      case 'brain_task_gate_failed': {
        const taskId = requireString(args, 'taskId')
        const handoverSummary = requireString(args, 'handoverSummary')
        const task = await this.brain.markTaskGateFailed(taskId, handoverSummary, signal)
        return { task }
      }

      case 'brain_task_submit_review': {
        const taskId = requireString(args, 'taskId')
        const handoverSummary = requireString(args, 'handoverSummary')
        const task = await this.brain.submitTaskForReview(taskId, handoverSummary, signal)
        return { task }
      }

      case 'brain_task_complete': {
        const taskId = requireString(args, 'taskId')
        const handoverSummary = optionalString(args, 'handoverSummary')
        const task = await this.brain.completeTask(taskId, handoverSummary, signal)
        return { task }
      }

      case 'brain_compile_context': {
        const targetEngine = parseSourceEngine(args.targetEngine, 'targetEngine')
        const rawFormat = optionalString(args, 'vendorFormat')
        const vendorFormat = rawFormat
          ? parseEnum<'raw' | VendorAdapterTarget>(
              rawFormat,
              ['raw', 'gemini', 'claude', 'openai'],
              'vendorFormat'
            )
          : 'raw'

        const systemContract = optionalString(args, 'systemContract')
        const taskId = optionalString(args, 'taskId')
        const frozenContractFiles = optionalStringArray(args, 'frozenContractFiles')
        const includeRepoMap = optionalBoolean(args, 'includeRepoMap')
        const includeStaleAlerts = optionalBoolean(args, 'includeStaleAlerts')
        const includeReadyTasks = optionalBoolean(args, 'includeReadyTasks')
        const totalTokenBudget = optionalInt(args, 'totalTokenBudget')
        const prefixTokenBudget = optionalInt(args, 'prefixTokenBudget')
        const tailTokenBudget = optionalInt(args, 'tailTokenBudget')
        const maxRecentTurns = optionalInt(args, 'maxRecentTurns')
        const maxActiveFacts = optionalInt(args, 'maxActiveFacts')
        const fromSeq = optionalInt(args, 'fromSeq')
        const asOfSeq = optionalInt(args, 'asOfSeq')
        const repoMapTargetTokens = optionalInt(args, 'repoMapTargetTokens')
        const focusRelPaths = optionalStringArray(args, 'focusRelPaths')

        const compileOpts: CompileContextOptions = {
          targetEngine,
          ...(systemContract !== undefined ? { systemContract } : {}),
          ...(taskId !== undefined ? { taskId } : {}),
          ...(frozenContractFiles !== undefined ? { frozenContractFiles } : {}),
          ...(includeRepoMap !== undefined ? { includeRepoMap } : {}),
          ...(includeStaleAlerts !== undefined ? { includeStaleAlerts } : {}),
          ...(includeReadyTasks !== undefined ? { includeReadyTasks } : {}),
          ...(totalTokenBudget !== undefined ? { totalTokenBudget } : {}),
          ...(prefixTokenBudget !== undefined ? { prefixTokenBudget } : {}),
          ...(tailTokenBudget !== undefined ? { tailTokenBudget } : {}),
          ...(maxRecentTurns !== undefined ? { maxRecentTurns } : {}),
          ...(maxActiveFacts !== undefined ? { maxActiveFacts } : {}),
          ...(fromSeq !== undefined ? { fromSeq } : {}),
          ...(asOfSeq !== undefined ? { asOfSeq } : {}),
          ...(repoMapTargetTokens !== undefined || focusRelPaths !== undefined
            ? {
                repoMapOptions: {
                  ...(repoMapTargetTokens !== undefined ? { targetTokens: repoMapTargetTokens } : {}),
                  ...(focusRelPaths !== undefined ? { focusRelPaths } : {})
                }
              }
            : {}),
          signal
        }

        const compiled = await this.brain.compileContext(compileOpts)
        if (vendorFormat === 'raw') {
          return { compiled }
        }
        const formatted = formatVendorPayload(compiled, compiled.targetEngine, {
          adapter: vendorFormat
        })
        return { compiled, formatted }
      }

      case 'brain_swarm_triage': {
        const taskIds = optionalStringArray(args, 'taskIds')
        const includeAstCoupling = optionalBoolean(args, 'includeAstCoupling')
        const minParallelTasks = optionalInt(args, 'minParallelTasks')
        const maxParallelWorkers = optionalInt(args, 'maxParallelWorkers')
        const maxCrossTaskEdges = optionalInt(args, 'maxCrossTaskEdges')
        const maxCouplingScore = optionalNumber(args, 'maxCouplingScore')
        const minParallelismRatio = optionalNumber(args, 'minParallelismRatio')
        const strict = optionalBoolean(args, 'strict')
        const decision = await this.brain.evaluateSwarmTriage({
          ...(taskIds ? { taskIds } : {}),
          ...(includeAstCoupling !== undefined ? { includeAstCoupling } : {}),
          ...(minParallelTasks !== undefined ? { minParallelTasks } : {}),
          ...(maxParallelWorkers !== undefined ? { maxParallelWorkers } : {}),
          ...(maxCrossTaskEdges !== undefined ? { maxCrossTaskEdges } : {}),
          ...(maxCouplingScore !== undefined ? { maxCouplingScore } : {}),
          ...(minParallelismRatio !== undefined ? { minParallelismRatio } : {}),
          ...(strict !== undefined ? { strict } : {}),
          signal
        })
        return { decision }
      }

      case 'brain_worktree_create': {
        const taskId = requireString(args, 'taskId')
        const ownedFiles = optionalStringArray(args, 'ownedFiles')
        const branchName = optionalString(args, 'branchName')
        const baseRef = optionalString(args, 'baseRef')
        const claimTask = optionalBoolean(args, 'claimTask')
        const worker = optionalString(args, 'worker')

        const parseMode = (key: string): ProvisionMode | undefined => {
          const raw = optionalString(args, key)
          return raw ? parseEnum<ProvisionMode>(raw, ['copy', 'symlink', 'auto', 'skip'], key) : undefined
        }
        const envFiles = parseMode('envFiles')
        const lockfiles = parseMode('lockfiles')
        const dependencyDirs = parseMode('dependencyDirs')
        const extraUntrackedPaths = optionalStringArray(args, 'extraUntrackedPaths')
        const provisionPolicy: WorktreeProvisionPolicy | undefined =
          envFiles || lockfiles || dependencyDirs || extraUntrackedPaths
            ? {
                ...(envFiles ? { envFiles } : {}),
                ...(lockfiles ? { lockfiles } : {}),
                ...(dependencyDirs ? { dependencyDirs } : {}),
                ...(extraUntrackedPaths ? { extraUntrackedPaths } : {})
              }
            : undefined

        const record = await this.brain.createWorktree({
          taskId,
          ...(ownedFiles ? { ownedFiles } : {}),
          ...(branchName ? { branchName } : {}),
          ...(baseRef ? { baseRef } : {}),
          ...(claimTask !== undefined ? { claimTask } : {}),
          ...(worker ? { worker } : {}),
          ...(provisionPolicy ? { provisionPolicy } : {}),
          signal
        })
        return { worktree: record }
      }

      case 'brain_worktree_list': {
        const worktrees = await this.brain.listWorktrees(signal)
        return { worktrees }
      }

      case 'brain_worktree_check_diff': {
        const taskId = requireString(args, 'taskId')
        const report = await this.brain.checkWorktreeOwnership(taskId, signal)
        return { report }
      }

      case 'brain_worktree_merge': {
        const taskId = requireString(args, 'taskId')
        const rawStrategy = optionalString(args, 'strategy')
        const strategy = rawStrategy
          ? parseEnum<WorktreeMergeStrategy>(rawStrategy, ['no-ff', 'ff-only', 'squash'], 'strategy')
          : undefined
        const autoCommitDirty = optionalBoolean(args, 'autoCommitDirty')
        const commitMessage = optionalString(args, 'commitMessage')
        const cleanup = optionalBoolean(args, 'cleanup')
        const completeTask = optionalBoolean(args, 'completeTask')
        const handoverSummary = optionalString(args, 'handoverSummary')
        const result = await this.brain.mergeWorktree(taskId, {
          ...(strategy ? { strategy } : {}),
          ...(autoCommitDirty !== undefined ? { autoCommitDirty } : {}),
          ...(commitMessage ? { commitMessage } : {}),
          ...(cleanup !== undefined ? { cleanup } : {}),
          ...(completeTask !== undefined ? { completeTask } : {}),
          ...(handoverSummary ? { handoverSummary } : {}),
          signal
        })
        return { merge: result }
      }

      case 'brain_worktree_cleanup': {
        const taskId = requireString(args, 'taskId')
        const deleteBranch = optionalBoolean(args, 'deleteBranch')
        const worktree = await this.brain.cleanupWorktree(taskId, {
          ...(deleteBranch !== undefined ? { deleteBranch } : {}),
          signal
        })
        return { worktree }
      }

      case 'brain_deterministic_gate': {
        const taskId = optionalString(args, 'taskId')
        const worktreePath = optionalString(args, 'worktreePath')
        const verifyCmd = optionalString(args, 'verifyCmd')
        const enforceOwnedFiles = optionalBoolean(args, 'enforceOwnedFiles')
        const failFast = optionalBoolean(args, 'failFast')
        const updateTaskOnFailure = optionalBoolean(args, 'updateTaskOnFailure')

        let steps: GateCommandSpec[] | undefined
        if (args.steps !== undefined) {
          if (!Array.isArray(args.steps)) {
            throw new BrainError('VALIDATION_ERROR', 'Parameter "steps" must be an array.')
          }
          steps = args.steps.map((raw, idx) => {
            if (!isPlainObject(raw)) {
              throw new BrainError('VALIDATION_ERROR', `Gate step[${idx}] must be an object.`)
            }
            const name = requireString(raw, 'name')
            const command = requireString(raw, 'command')
            const stepArgs = optionalStringArray(raw, 'args')
            const timeoutMs = optionalInt(raw, 'timeoutMs')
            return {
              name,
              command,
              ...(stepArgs ? { args: stepArgs } : {}),
              ...(timeoutMs !== undefined ? { timeoutMs } : {})
            }
          })
        }

        const gate = await this.brain.runDeterministicGate({
          ...(taskId ? { taskId } : {}),
          ...(worktreePath ? { worktreePath } : {}),
          ...(verifyCmd ? { verifyCmd } : {}),
          ...(steps ? { steps } : {}),
          ...(enforceOwnedFiles !== undefined ? { enforceOwnedFiles } : {}),
          ...(failFast !== undefined ? { failFast } : {}),
          ...(updateTaskOnFailure !== undefined ? { updateTaskOnFailure } : {}),
          signal
        })
        return { gate }
      }

      case 'brain_blackboard_post': {
        const taskId = optionalString(args, 'taskId')
        const author = requireString(args, 'author')
        const kind = parseEnum<BlackboardEntryKind>(
          requireString(args, 'kind'),
          ['finding', 'decision', 'contract_note', 'gate_failure', 'critic_review', 'arbiter_ruling', 'handover'],
          'kind'
        )
        const rawSev = optionalString(args, 'severity')
        const severity = rawSev
          ? parseEnum<BlackboardSeverity>(rawSev, ['info', 'warning', 'blocker'], 'severity')
          : undefined
        const title = requireString(args, 'title')
        const body = requireString(args, 'body')
        const fileRefs = optionalStringArray(args, 'fileRefs')
        const entry = await this.brain.postBlackboardEntry(
          {
            ...(taskId ? { taskId } : {}),
            author,
            kind,
            ...(severity ? { severity } : {}),
            title,
            body,
            ...(fileRefs ? { fileRefs } : {})
          },
          signal
        )
        return { entry }
      }

      case 'brain_blackboard_query': {
        const taskId = optionalString(args, 'taskId')
        const rawKind = optionalString(args, 'kind')
        const kind = rawKind
          ? parseEnum<BlackboardEntryKind>(
              rawKind,
              ['finding', 'decision', 'contract_note', 'gate_failure', 'critic_review', 'arbiter_ruling', 'handover'],
              'kind'
            )
          : undefined
        const unresolvedOnly = optionalBoolean(args, 'unresolvedOnly')
        const limit = optionalInt(args, 'limit')
        const entries = this.brain.queryBlackboard({
          ...(taskId ? { taskId } : {}),
          ...(kind ? { kind } : {}),
          ...(unresolvedOnly !== undefined ? { unresolvedOnly } : {}),
          ...(limit !== undefined ? { limit } : {})
        })
        return { entries }
      }

      case 'brain_blackboard_resolve': {
        const entryId = requireString(args, 'entryId')
        const resolvedBy = requireString(args, 'resolvedBy')
        const resolutionNote = optionalString(args, 'resolutionNote')
        const entry = await this.brain.resolveBlackboardEntry(
          entryId,
          resolvedBy,
          resolutionNote,
          signal
        )
        return { entry }
      }

      case 'brain_review_packet': {
        const taskId = requireString(args, 'taskId')
        const verifyCmd = optionalString(args, 'verifyCmd')
        const frozenContractFiles = optionalStringArray(args, 'frozenContractFiles')
        const targetTokens = optionalInt(args, 'targetTokens')
        const task = this.brain.getTask(taskId)
        if (!task) {
          throw new BrainError('NOT_FOUND', `Task not found: "${taskId}"`)
        }
        const effectiveVerify = verifyCmd ?? task.verifyCmd
        let gateResult
        if (effectiveVerify) {
          gateResult = await this.brain.runDeterministicGate({
            taskId,
            verifyCmd: effectiveVerify,
            signal
          })
        } else {
          const diffReport = await this.brain.checkWorktreeOwnership(taskId, signal)
          gateResult = {
            passed: diffReport.ownershipCompliant,
            worktreePath: diffReport.worktreePath,
            taskId,
            llmCallsMade: 0 as const,
            totalDurationMs: 0,
            steps: [],
            ownershipViolations: diffReport.ownershipViolations,
            handoverSummary: diffReport.ownershipCompliant
              ? `Ownership guard passed (${diffReport.changedFiles.length} changed file(s); 0 LLM calls).`
              : `Ownership violations: [${diffReport.ownershipViolations.join(', ')}].`,
            checkedAt: new Date().toISOString()
          }
          if (!gateResult.passed) {
            await this.brain.postBlackboardEntry(
              {
                taskId,
                author: 'deterministic-gate',
                kind: 'gate_failure',
                severity: 'blocker',
                title: `Ownership gate failed for ${taskId}`,
                body: gateResult.handoverSummary,
                fileRefs: gateResult.ownershipViolations
              },
              signal
            )
          }
        }
        if (!gateResult.passed) {
          return { gateFailed: true, gateResult }
        }
        const packet = await this.brain.buildReviewPacket({
          taskId,
          gateResult,
          ...(frozenContractFiles ? { frozenContractFiles } : {}),
          ...(targetTokens !== undefined ? { targetTokens } : {}),
          signal
        })
        return { gateFailed: false, gateResult, packet }
      }

      default:
        throw new BrainError('NOT_FOUND', `Unhandled tool: "${name}"`) 
    }
  }

  start(): Promise<void> {
    if (this.started) {
      return Promise.resolve()
    }
    this.started = true

    return new Promise<void>((resolve) => {
      this.runResolve = resolve

      const onData = (chunk: Buffer | string) => {
        const text = typeof chunk === 'string' ? chunk : this.decoder.write(chunk)
        this.buffer += text
        let idx = this.buffer.indexOf('\n')
        while (idx !== -1) {
          const line = this.buffer.slice(0, idx)
          this.buffer = this.buffer.slice(idx + 1)
          this.trackLineProcessing(line)
          idx = this.buffer.indexOf('\n')
        }
      }

      const detach = () => {
        this.input.off('data', onData)
        this.input.off('end', onEnd)
        this.input.off('close', onEnd)
        this.detachInputListeners = undefined
      }
      this.detachInputListeners = detach

      const onEnd = () => {
        this.buffer += this.decoder.end()
        if (this.buffer.trim().length > 0) {
          const tail = this.buffer
          this.buffer = ''
          this.trackLineProcessing(tail)
        }
        this.inputEnded = true
        detach()
        this.maybeFinish()
      }

      this.input.on('data', onData)
      this.input.once('end', onEnd)
      this.input.once('close', onEnd)
      this.input.resume()
    })
  }

  async stop(): Promise<void> {
    this.stopped = true
    this.detachInputListeners?.()
    for (const ac of this.activeRequests.values()) {
      ac.abort(new Error('MCP server stopping'))
    }
    this.activeRequests.clear()
    await Promise.allSettled(Array.from(this.inFlightPromises))
    await this.writeChain
    this.brain.close()
    this.maybeFinish()
  }
}

export interface RunStdioMcpOptions {
  workspaceRoot: string
  brainDir?: string
  input?: Readable
  output?: Writable
  stderr?: Writable
}

export function parseMcpCliArgs(
  argv: string[],
  cwd: string = process.cwd(),
  env: NodeJS.ProcessEnv = process.env
): { workspaceRoot: string; brainDir?: string } {
  let workspaceArg = env.ELIXIR_BRAIN_WORKSPACE
  let brainDirArg = env.ELIXIR_BRAIN_DIR

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if ((arg === '--workspace' || arg === '-w') && argv[i + 1]) {
      workspaceArg = argv[i + 1]
      i += 1
    } else if (arg?.startsWith('--workspace=')) {
      workspaceArg = arg.slice('--workspace='.length)
    } else if (arg === '--brain-dir' && argv[i + 1]) {
      brainDirArg = argv[i + 1]
      i += 1
    } else if (arg?.startsWith('--brain-dir=')) {
      brainDirArg = arg.slice('--brain-dir='.length)
    }
  }

  const workspaceRoot = path.resolve(cwd, workspaceArg ?? '.')
  const brainDir = brainDirArg ? path.resolve(cwd, brainDirArg) : undefined
  return { workspaceRoot, ...(brainDir ? { brainDir } : {}) }
}

export async function runStdioMcpServer(options: RunStdioMcpOptions): Promise<void> {
  const brain = new ElixirBrain({
    workspaceRoot: options.workspaceRoot,
    ...(options.brainDir ? { brainDir: options.brainDir } : {})
  })
  const server = new ElixirBrainMcpServer({
    brain,
    input: options.input ?? process.stdin,
    output: options.output ?? process.stdout,
    stderr: options.stderr ?? process.stderr
  })
  await server.start()
  await server.stop()
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1]
  if (!entry) return false
  try {
    return realpathSync(path.resolve(entry)) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isExecutedDirectly()) {
  const parsed = parseMcpCliArgs(process.argv.slice(2))
  runStdioMcpServer(parsed).catch((err) => {
    process.stderr.write(
      `[${SERVER_NAME}] Fatal error: ${err instanceof Error ? err.message : String(err)}\n`,
      'utf8'
    )
    process.exitCode = 1
  })
}
