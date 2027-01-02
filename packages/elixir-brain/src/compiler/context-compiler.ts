import { readFile } from 'node:fs/promises'
import type { BuildRepoMapOptions, RepoMapResult } from '../ast/repo-map.js'
import { computeSha256 } from '../freshness/file-freshness.js'
import type { CompiledTurn } from '../memory/event-log.js'
import { isSensitiveRelPath, resolveJailedPath } from '../security/folder-jail.js'
import type { PersistedTaskRecord } from '../tasks/task-dag.js'
import {
  assertNotAborted,
  BrainError,
  type FactConfidence,
  type FreshnessCheckResult,
  type SourceEngine,
  type TaskStatus,
  type TemporalFact,
  type TemporalFactKind
} from '../types/contracts.js'

const DEFAULT_TOTAL_TOKEN_BUDGET = 12000
const DEFAULT_MAX_RECENT_TURNS = 20
const DEFAULT_MAX_ACTIVE_FACTS = 40

const DEFAULT_SYSTEM_CONTRACT = [
  'Follow workspace architectural contracts, FolderJail boundaries, and bi-temporal decisions.',
  'Verify edits deterministically against existing types and tests; never rely on stale disk state.'
].join('\n')

export function estimateTokens(text: string): number {
  if (!text) return 0
  return Math.ceil(text.length / 4)
}

function normalizeLf(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

function truncateToTokenBudget(
  text: string,
  maxTokens: number
): { text: string; truncated: boolean } {
  if (maxTokens <= 0) {
    return { text: '', truncated: text.length > 0 }
  }
  if (estimateTokens(text) <= maxTokens) {
    return { text, truncated: false }
  }
  const maxChars = maxTokens * 4
  const marker = '\n...[truncated]'
  if (maxChars <= marker.length + 8) {
    return { text: text.slice(0, maxChars), truncated: true }
  }
  const sliceLimit = maxChars - marker.length
  const rawSlice = text.slice(0, sliceLimit)
  const lastNewline = rawSlice.lastIndexOf('\n')
  const cut = lastNewline >= Math.floor(sliceLimit * 0.5) ? rawSlice.slice(0, lastNewline) : rawSlice
  return {
    text: `${cut.trimEnd()}${marker}`,
    truncated: true
  }
}

export interface FrozenContractBlock {
  label: string
  content: string
}

export interface CompileContextOptions {
  targetEngine: SourceEngine
  systemContract?: string
  taskId?: string
  frozenContractFiles?: string[]
  frozenContracts?: FrozenContractBlock[]
  includeRepoMap?: boolean
  repoMap?: RepoMapResult
  repoMapOptions?: BuildRepoMapOptions
  includeStaleAlerts?: boolean
  includeReadyTasks?: boolean
  totalTokenBudget?: number
  prefixTokenBudget?: number
  tailTokenBudget?: number
  maxRecentTurns?: number
  maxActiveFacts?: number
  fromSeq?: number
  asOfSeq?: number
  signal?: AbortSignal
}

export interface ContextPrefixSection {
  text: string
  sha256: string
  estimatedTokens: number
  budgetTokens: number
  truncated: boolean
  systemContractTokens: number
  frozenContractCount: number
  repoMapFilesIndexed: number
}

export interface ContextVolatileTailSection {
  text: string
  volatileStateText: string
  sha256: string
  estimatedTokens: number
  stateEstimatedTokens: number
  turnsEstimatedTokens: number
  budgetTokens: number
  truncated: boolean
  staleAlertCount: number
  activeFactCount: number
  includedFactCount: number
  readyTaskCount: number
  selectedTaskId?: string
  includedTurnCount: number
  droppedTurnCount: number
  strippedTurnCount: number
}

export interface CompiledContext {
  targetEngine: SourceEngine
  prefix: ContextPrefixSection
  tail: ContextVolatileTailSection
  turns: CompiledTurn[]
  staleAlerts: FreshnessCheckResult[]
  activeFacts: TemporalFact[]
  readyTasks: PersistedTaskRecord[]
  selectedTask?: PersistedTaskRecord
  totalEstimatedTokens: number
  totalTokenBudget: number
  compiledAtSeq: number
}

export interface ContextCompilerDeps {
  workspaceRoot: string
  getLatestSeq: () => number
  compileHistoryForEngine: (
    targetEngine: SourceEngine,
    options?: { limit?: number; fromSeq?: number }
  ) => CompiledTurn[]
  getActiveFacts: (options?: {
    kind?: TemporalFactKind
    confidence?: FactConfidence
    tag?: string
    asOfSeq?: number
  }) => TemporalFact[]
  getStaleAlerts: (signal?: AbortSignal) => Promise<FreshnessCheckResult[]>
  getReadyTasks: () => PersistedTaskRecord[]
  getTask: (taskId: string) => PersistedTaskRecord | undefined
  listTasks: (status?: TaskStatus) => PersistedTaskRecord[]
  buildRepoMap: (options?: BuildRepoMapOptions) => Promise<RepoMapResult>
}

const CONFIDENCE_RANK: Record<FactConfidence, number> = {
  verified: 3,
  assumed: 2,
  proposed: 1
}

const FACT_KIND_RANK: Record<TemporalFactKind, number> = {
  constraint: 4,
  decision: 3,
  fact: 2,
  assumption: 1
}

function prioritizeFacts(facts: TemporalFact[]): TemporalFact[] {
  return [...facts].sort((a, b) => {
    const confDiff = CONFIDENCE_RANK[b.confidence] - CONFIDENCE_RANK[a.confidence]
    if (confDiff !== 0) return confDiff
    const kindDiff = FACT_KIND_RANK[b.kind] - FACT_KIND_RANK[a.kind]
    if (kindDiff !== 0) return kindDiff
    if (b.validFromSeq !== a.validFromSeq) return b.validFromSeq - a.validFromSeq
    return a.id.localeCompare(b.id)
  })
}

function formatTurnLine(turn: CompiledTurn): string {
  const payload = turn.payload ?? {}
  const rawText =
    typeof payload.text === 'string'
      ? payload.text
      : typeof payload.summary === 'string'
        ? payload.summary
        : JSON.stringify(payload)
  const clean = normalizeLf(rawText).replace(/\n+/g, ' ').trim()
  const engineTag = `${turn.sourceEngine.vendor}/${turn.sourceEngine.model}`
  const strippedTag = turn.strippedProviderMeta ? ' [opaque-meta-stripped]' : ''
  return `- [seq=${turn.seq}][${turn.kind}][${engineTag}${strippedTag}] ${clean}`
}

function formatFactLine(fact: TemporalFact): string {
  const tags = fact.tags && fact.tags.length > 0 ? ` tags=[${fact.tags.join(',')}]` : ''
  const text = normalizeLf(fact.text).replace(/\n+/g, ' ').trim()
  return `- [${fact.kind}|${fact.confidence}|seq=${fact.validFromSeq}${tags}] ${text} (id=${fact.id})`
}

function formatStaleLine(alert: FreshnessCheckResult): string {
  const indexed = alert.indexedSha256 ? alert.indexedSha256.slice(0, 12) : 'none'
  const disk = alert.diskSha256 ? alert.diskSha256.slice(0, 12) : 'missing'
  return `- [STALE ON DISK] ${alert.relPath} (status=${alert.status}, lastEditor=${alert.lastEditor ?? 'unknown'}, indexed=${indexed}, disk=${disk})`
}

function formatSelectedTaskSection(
  selectedTask: PersistedTaskRecord | undefined,
  readyTasks: PersistedTaskRecord[],
  totalTaskCount: number
): string {
  const lines: string[] = ['## Ready Task & Active DAG']
  if (!selectedTask) {
    lines.push(`- No ready task selected (totalTasks=${totalTaskCount}, ready=${readyTasks.length}).`)
    return lines.join('\n')
  }
  lines.push(`- Selected Task: ${selectedTask.id} — ${selectedTask.title} [status=${selectedTask.status}]`)
  if (selectedTask.ownedFiles.length > 0) {
    lines.push(`- Owned Files: ${selectedTask.ownedFiles.join(', ')}`)
  }
  if (selectedTask.contractRefs.length > 0) {
    lines.push(`- Contract Refs: ${selectedTask.contractRefs.join(', ')}`)
  }
  if (selectedTask.deps.length > 0) {
    lines.push(`- Dependencies: ${selectedTask.deps.join(', ')}`)
  }
  if (selectedTask.verifyCmd) {
    lines.push(`- Verify Cmd: ${selectedTask.verifyCmd}`)
  }
  if (selectedTask.handoverSummary) {
    lines.push(`- Handover: ${normalizeLf(selectedTask.handoverSummary).trim()}`)
  }
  const otherReady = readyTasks.filter((t) => t.id !== selectedTask.id).map((t) => t.id)
  if (otherReady.length > 0) {
    lines.push(`- Other Ready Tasks: ${otherReady.join(', ')}`)
  }
  return lines.join('\n')
}

export class ContextCompiler {
  private readonly deps: ContextCompilerDeps

  constructor(deps: ContextCompilerDeps) {
    this.deps = deps
  }

  async compile(options: CompileContextOptions): Promise<CompiledContext> {
    assertNotAborted(options.signal)

    const targetVendor = options.targetEngine?.vendor?.trim()
    const targetModel = options.targetEngine?.model?.trim()
    if (!targetVendor || !targetModel) {
      throw new BrainError(
        'VALIDATION_ERROR',
        'Context compilation requires targetEngine.vendor and targetEngine.model.'
      )
    }
    const targetEngine: SourceEngine = {
      vendor: targetVendor,
      model: targetModel,
      ...(options.targetEngine.modelFamily?.trim()
        ? { modelFamily: options.targetEngine.modelFamily.trim() }
        : {})
    }

    const totalTokenBudget = options.totalTokenBudget ?? DEFAULT_TOTAL_TOKEN_BUDGET
    if (!Number.isFinite(totalTokenBudget) || totalTokenBudget < 1) {
      throw new BrainError('VALIDATION_ERROR', 'totalTokenBudget must be a positive number.')
    }
    const cleanTotalBudget = Math.floor(totalTokenBudget)

    if (options.prefixTokenBudget !== undefined) {
      if (!Number.isFinite(options.prefixTokenBudget) || options.prefixTokenBudget < 0) {
        throw new BrainError('VALIDATION_ERROR', 'prefixTokenBudget must be non-negative.')
      }
    }
    if (options.tailTokenBudget !== undefined) {
      if (!Number.isFinite(options.tailTokenBudget) || options.tailTokenBudget < 0) {
        throw new BrainError('VALIDATION_ERROR', 'tailTokenBudget must be non-negative.')
      }
    }

    // Prefix budget depends ONLY on total/prefix budget config so volatile tail mutations
    // never alter prefix sizing or invalidate prompt caches.
    const prefixBudget =
      options.prefixTokenBudget !== undefined
        ? Math.min(Math.floor(options.prefixTokenBudget), cleanTotalBudget)
        : Math.max(1, Math.floor(cleanTotalBudget * 0.55))

    // Validate requested task upfront before reading disk/AST.
    const readyTasks = options.includeReadyTasks !== false ? this.deps.getReadyTasks() : []
    let selectedTask: PersistedTaskRecord | undefined
    if (options.taskId !== undefined) {
      selectedTask = this.deps.getTask(options.taskId)
      if (!selectedTask) {
        throw new BrainError('NOT_FOUND', `Task not found for context compile: "${options.taskId}"`) 
      }
    } else {
      selectedTask = readyTasks[0]
    }

    // --- 1. Build [Immutable Cache Prefix] ---
    const systemBody =
      options.systemContract !== undefined
        ? normalizeLf(options.systemContract).trim()
        : DEFAULT_SYSTEM_CONTRACT
    const systemSection = systemBody ? `## System Contract\n${systemBody}` : ''

    const frozenMap = new Map<string, string>()
    for (const rawFile of options.frozenContractFiles ?? []) {
      assertNotAborted(options.signal)
      const resolved = await resolveJailedPath(this.deps.workspaceRoot, rawFile, {
        signal: options.signal
      })
      if (isSensitiveRelPath(resolved.relPath)) {
        throw new BrainError(
          'JAIL_VIOLATION',
          `Refusing to embed sensitive file in prompt prefix: "${resolved.relPath}"`
        )
      }
      let content: string
      try {
        content = await readFile(resolved.absPath, 'utf8')
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
          throw new BrainError(
            'NOT_FOUND',
            `Frozen contract file not found: "${resolved.relPath}"`
          )
        }
        throw new BrainError(
          'IO_ERROR',
          `Failed to read frozen contract file "${resolved.relPath}"`,
          { cause: err }
        )
      }
      frozenMap.set(`file:${resolved.relPath}`, normalizeLf(content).trimEnd())
    }

    for (const block of options.frozenContracts ?? []) {
      const label = block.label?.trim()
      if (!label) {
        throw new BrainError('VALIDATION_ERROR', 'Frozen contract block requires a non-empty label.')
      }
      frozenMap.set(label, normalizeLf(block.content ?? '').trimEnd())
    }

    const sortedFrozenEntries = Array.from(frozenMap.entries()).sort(([a], [b]) =>
      a.localeCompare(b)
    )
    const frozenSection =
      sortedFrozenEntries.length > 0
        ? [
            '## Frozen Contracts',
            ...sortedFrozenEntries.map(([label, content]) => `### ${label}\n${content}`)
          ].join('\n\n')
        : ''

    const prefixBaseParts = ['[Immutable Cache Prefix]']
    if (systemSection) prefixBaseParts.push(systemSection)
    if (frozenSection) prefixBaseParts.push(frozenSection)
    const preMapPrefixText = prefixBaseParts.join('\n\n')
    const preMapTokens = estimateTokens(preMapPrefixText)

    let repoMapSection = ''
    let repoMapFilesIndexed = 0
    if (options.includeRepoMap !== false) {
      let repoMapResult = options.repoMap
      if (!repoMapResult) {
        const remainingPrefix = Math.max(0, prefixBudget - preMapTokens - 8)
        if (remainingPrefix >= 64) {
          const requestedTarget = options.repoMapOptions?.targetTokens
          const targetTokens =
            requestedTarget !== undefined
              ? Math.max(64, Math.min(requestedTarget, remainingPrefix))
              : remainingPrefix
          repoMapResult = await this.deps.buildRepoMap({
            ...options.repoMapOptions,
            targetTokens,
            signal: options.signal
          })
        }
      }
      if (repoMapResult) {
        repoMapFilesIndexed = repoMapResult.filesIndexed
        const cleanMap = normalizeLf(repoMapResult.markdown).trim()
        if (cleanMap) {
          repoMapSection = `## Ranked AST RepoMap\n${cleanMap}`
        }
      }
    }

    const rawPrefixParts = [...prefixBaseParts]
    if (repoMapSection) rawPrefixParts.push(repoMapSection)
    const rawPrefixText = `${rawPrefixParts.join('\n\n')}\n`
    const fittedPrefix = truncateToTokenBudget(rawPrefixText, prefixBudget)
    const prefixText = fittedPrefix.text
    const prefixTokens = estimateTokens(prefixText)

    // --- 2. Build [Volatile Tail] ---
    const remainingTotal = Math.max(0, cleanTotalBudget - prefixTokens)
    const tailBudget =
      options.tailTokenBudget !== undefined
        ? Math.min(Math.floor(options.tailTokenBudget), remainingTotal)
        : remainingTotal

    const staleAlerts =
      options.includeStaleAlerts !== false ? await this.deps.getStaleAlerts(options.signal) : []
    assertNotAborted(options.signal)

    const allActiveFacts = this.deps.getActiveFacts(
      options.asOfSeq !== undefined ? { asOfSeq: options.asOfSeq } : undefined
    )
    const maxActiveFacts = Math.max(0, options.maxActiveFacts ?? DEFAULT_MAX_ACTIVE_FACTS)
    const prioritizedFacts = prioritizeFacts(allActiveFacts).slice(0, maxActiveFacts)

    const maxRecentTurns = Math.max(0, options.maxRecentTurns ?? DEFAULT_MAX_RECENT_TURNS)
    const candidateTurns =
      maxRecentTurns > 0
        ? this.deps.compileHistoryForEngine(targetEngine, {
            limit: maxRecentTurns,
            ...(options.fromSeq !== undefined ? { fromSeq: options.fromSeq } : {})
          })
        : []

    const staleLines = ['## [STALE ON DISK] Freshness Alerts']
    if (staleAlerts.length === 0) {
      staleLines.push('- None (all tracked files fresh on disk).')
    } else {
      for (const alert of staleAlerts) {
        staleLines.push(formatStaleLine(alert))
      }
    }
    const staleSection = staleLines.join('\n')

    const totalTaskCount = this.deps.listTasks().length
    const taskSection = formatSelectedTaskSection(selectedTask, readyTasks, totalTaskCount)

    // Core high-priority volatile header + stale alerts + task state.
    const baseVolatileParts = ['[Volatile Tail]', staleSection, taskSection]
    const baseVolatileText = baseVolatileParts.join('\n\n')
    const baseVolatileTokens = estimateTokens(baseVolatileText)
    const remainingAfterCore = Math.max(0, tailBudget - baseVolatileTokens)

    // Reserve balance between active facts and newest canonical turns when both exist.
    const factBudget =
      candidateTurns.length > 0 && prioritizedFacts.length > 0
        ? Math.floor(remainingAfterCore * 0.45)
        : remainingAfterCore

    const includedFacts: TemporalFact[] = []
    const factLines: string[] = ['## Active Bi-Temporal Decisions & Facts']
    let factChars = factLines[0]!.length + 2
    if (prioritizedFacts.length === 0) {
      const noneLine = '- None.'
      if (Math.ceil((factChars + noneLine.length) / 4) <= factBudget) {
        factLines.push(noneLine)
        factChars += noneLine.length + 1
      }
    } else {
      for (const fact of prioritizedFacts) {
        const line = formatFactLine(fact)
        const nextTokens = Math.ceil((factChars + line.length + 2) / 4)
        if (nextTokens > factBudget && includedFacts.length > 0) break
        if (nextTokens > remainingAfterCore) break
        factLines.push(line)
        factChars += line.length + 1
        includedFacts.push(fact)
      }
      if (includedFacts.length === 0 && prioritizedFacts.length > 0) {
        factLines.push(`- (${prioritizedFacts.length} facts omitted due to token budget)`)
      }
    }
    const factSection = factLines.join('\n')

    const rawVolatileState = `${[...baseVolatileParts, factSection].join('\n\n')}\n`
    const fittedVolatileState = truncateToTokenBudget(rawVolatileState, tailBudget)
    const volatileStateText = fittedVolatileState.text
    const stateTokens = estimateTokens(volatileStateText)

    // Pack newest canonical turns from newest -> oldest inside remaining tail budget.
    const turnsBudget = Math.max(0, tailBudget - stateTokens)
    const turnsHeader = '## Recent Canonical Turns'
    const chosenTurnsReversed: CompiledTurn[] = []
    let turnLinesChars = turnsHeader.length + 4

    for (let i = candidateTurns.length - 1; i >= 0; i -= 1) {
      const turn = candidateTurns[i]!
      const line = formatTurnLine(turn)
      const projectedTokens = Math.ceil((turnLinesChars + line.length + 1) / 4)
      if (projectedTokens > turnsBudget) break
      chosenTurnsReversed.push(turn)
      turnLinesChars += line.length + 1
    }

    const includedTurns = chosenTurnsReversed.reverse()
    const droppedTurnCount = candidateTurns.length - includedTurns.length

    let turnsSection = ''
    if (includedTurns.length > 0) {
      const lines = [turnsHeader]
      if (droppedTurnCount > 0) {
        lines.push(`- (${droppedTurnCount} older turn(s) trimmed to honor token budget)`) 
      }
      for (const t of includedTurns) {
        lines.push(formatTurnLine(t))
      }
      turnsSection = lines.join('\n')
    } else if (candidateTurns.length === 0 && turnsBudget >= 10) {
      turnsSection = `${turnsHeader}\n- None.`
    } else if (droppedTurnCount > 0 && turnsBudget >= 16) {
      turnsSection = `${turnsHeader}\n- (${droppedTurnCount} turn(s) omitted due to token budget)`
    }

    const rawTailText = turnsSection
      ? `${volatileStateText.trimEnd()}\n\n${turnsSection}\n`
      : volatileStateText
    const fittedTail = truncateToTokenBudget(rawTailText, tailBudget)
    const tailText = fittedTail.text
    const tailTokens = estimateTokens(tailText)

    const strippedTurnCount = includedTurns.filter((t) => t.strippedProviderMeta).length

    return {
      targetEngine,
      prefix: {
        text: prefixText,
        sha256: computeSha256(prefixText),
        estimatedTokens: prefixTokens,
        budgetTokens: prefixBudget,
        truncated: fittedPrefix.truncated,
        systemContractTokens: estimateTokens(systemSection),
        frozenContractCount: sortedFrozenEntries.length,
        repoMapFilesIndexed
      },
      tail: {
        text: tailText,
        volatileStateText,
        sha256: computeSha256(tailText),
        estimatedTokens: tailTokens,
        stateEstimatedTokens: stateTokens,
        turnsEstimatedTokens: Math.max(0, tailTokens - stateTokens),
        budgetTokens: tailBudget,
        truncated:
          fittedVolatileState.truncated ||
          fittedTail.truncated ||
          droppedTurnCount > 0 ||
          includedFacts.length < prioritizedFacts.length,
        staleAlertCount: staleAlerts.length,
        activeFactCount: allActiveFacts.length,
        includedFactCount: includedFacts.length,
        readyTaskCount: readyTasks.length,
        ...(selectedTask ? { selectedTaskId: selectedTask.id } : {}),
        includedTurnCount: includedTurns.length,
        droppedTurnCount,
        strippedTurnCount
      },
      turns: includedTurns,
      staleAlerts,
      activeFacts: includedFacts,
      readyTasks,
      ...(selectedTask ? { selectedTask } : {}),
      totalEstimatedTokens: prefixTokens + tailTokens,
      totalTokenBudget: cleanTotalBudget,
      compiledAtSeq: this.deps.getLatestSeq()
    }
  }
}
