import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { estimateTokens } from '../compiler/context-compiler.js'
import { computeSha256 } from '../freshness/file-freshness.js'
import { isSensitiveRelPath, normalizeRelPath, resolveJailedPath } from '../security/folder-jail.js'
import { appendJsonlLine, readJsonlSafe } from '../storage/atomic-jsonl.js'
import type { PersistedTaskRecord } from '../tasks/task-dag.js'
import { assertNotAborted, BrainError } from '../types/contracts.js'
import type { DeterministicGateResult } from './deterministic-gate.js'

export type BlackboardEntryKind =
  | 'finding'
  | 'decision'
  | 'contract_note'
  | 'gate_failure'
  | 'critic_review'
  | 'arbiter_ruling'
  | 'handover'

export type BlackboardSeverity = 'info' | 'warning' | 'blocker'

export interface BlackboardEntry {
  id: string
  seq: number
  taskId?: string
  author: string
  kind: BlackboardEntryKind
  severity: BlackboardSeverity
  title: string
  body: string
  fileRefs: string[]
  resolved: boolean
  resolvedBy?: string
  resolutionNote?: string
  resolvedAt?: string
  ts: string
}

export interface PostBlackboardInput {
  taskId?: string
  author: string
  kind: BlackboardEntryKind
  severity?: BlackboardSeverity
  title: string
  body: string
  fileRefs?: string[]
}

export interface QueryBlackboardOptions {
  taskId?: string
  kind?: BlackboardEntryKind
  unresolvedOnly?: boolean
  limit?: number
}

type BlackboardMutation =
  | { op: 'post'; entry: BlackboardEntry }
  | {
      op: 'resolve'
      entryId: string
      resolvedBy: string
      resolutionNote?: string
      resolvedAt: string
    }

export interface BuildReviewPacketOptions {
  workspaceRoot: string
  task: PersistedTaskRecord
  gateResult: DeterministicGateResult
  diffText: string
  changedFiles: string[]
  blackboardEntries?: BlackboardEntry[]
  frozenContractFiles?: string[]
  /** Target review budget (~2K-4K tokens). Default: 3200. */
  targetTokens?: number
  signal?: AbortSignal
}

export interface CompactReviewPacket {
  taskId: string
  targetTokens: number
  estimatedTokens: number
  truncated: boolean
  changedFiles: string[]
  diffIncludedTokens: number
  blackboardEntriesIncluded: number
  gatePassed: boolean
  markdown: string
  sha256: string
}

export interface CriticFinding {
  severity: BlackboardSeverity
  title: string
  detail: string
  fileRef?: string
}

export interface CriticVerdict {
  decision: 'approve' | 'request_changes' | 'escalate'
  summary: string
  findings?: CriticFinding[]
  reviewerId?: string
}

export interface ArbiterRuling {
  ruling: 'approve' | 'bounce' | 'reject'
  summary: string
  requiredFixes?: string[]
  arbiterId?: string
}

export interface ArbiterReviewInput {
  packet: CompactReviewPacket
  criticVerdict: CriticVerdict
  round: number
}

export interface ReviewRevisionContext {
  round: number
  packet: CompactReviewPacket
  criticVerdict: CriticVerdict
  arbiterRuling?: ArbiterRuling
  requiredFixes: string[]
}

export type ReviewOutcome = 'approved' | 'gate_failed' | 'changes_requested' | 'rejected'

export interface CriticArbiterLoopResult {
  taskId: string
  outcome: ReviewOutcome
  approved: boolean
  rounds: number
  llmCallsMade: number
  gateResult: DeterministicGateResult
  packet?: CompactReviewPacket
  criticVerdict?: CriticVerdict
  arbiterRuling?: ArbiterRuling
  handoverSummary: string
  blackboardEntryIds: string[]
}

const DEFAULT_REVIEW_PACKET_TOKENS = 3200

function normalizeLf(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

function truncateTextToTokens(
  text: string,
  maxTokens: number,
  marker = '\n...[truncated at token budget]'
): { text: string; truncated: boolean } {
  if (maxTokens <= 0) {
    return { text: '', truncated: text.length > 0 }
  }
  if (estimateTokens(text) <= maxTokens) {
    return { text, truncated: false }
  }
  const maxChars = maxTokens * 4
  if (maxChars <= marker.length + 8) {
    return { text: text.slice(0, maxChars), truncated: true }
  }
  const limit = maxChars - marker.length
  const slice = text.slice(0, limit)
  const nl = slice.lastIndexOf('\n')
  const cut = nl >= Math.floor(limit * 0.4) ? slice.slice(0, nl) : slice
  return { text: `${cut.trimEnd()}${marker}`, truncated: true }
}

/**
 * Shared Swarm Blackboard ledger (.elixir-brain/swarm-blackboard.jsonl).
 * Persists findings, contract notes, gate failures, and Critic/Arbiter rulings atomically.
 */
export class SwarmBlackboard {
  private readonly storePath: string
  private readonly entriesById = new Map<string, BlackboardEntry>()
  private readonly order: string[] = []
  private corruptLineCount = 0
  private maxObservedSeq = 0
  private loaded = false

  constructor(brainDir: string) {
    this.storePath = path.join(brainDir, 'swarm-blackboard.jsonl')
  }

  async load(
    onCorruptLine?: (info: { file: string; lineNumber: number; error: string }) => void,
    signal?: AbortSignal
  ): Promise<void> {
    assertNotAborted(signal)
    const res = await readJsonlSafe<BlackboardMutation>(this.storePath, signal)
    this.entriesById.clear()
    this.order.length = 0
    this.corruptLineCount = res.corruptLines.length
    this.maxObservedSeq = 0

    for (const bad of res.corruptLines) {
      onCorruptLine?.({ file: this.storePath, lineNumber: bad.lineNumber, error: bad.error })
    }
    for (const mut of res.records) {
      this.applyMutation(mut)
    }
    this.loaded = true
  }

  private assertLoaded(): void {
    if (!this.loaded) {
      throw new BrainError('NOT_INITIALIZED', 'SwarmBlackboard must be loaded before use.')
    }
  }

  private applyMutation(mut: BlackboardMutation): void {
    if (!mut || typeof mut !== 'object') return
    if (mut.op === 'post' && mut.entry) {
      this.entriesById.set(mut.entry.id, structuredClone(mut.entry))
      if (!this.order.includes(mut.entry.id)) {
        this.order.push(mut.entry.id)
      }
      if (mut.entry.seq > this.maxObservedSeq) {
        this.maxObservedSeq = mut.entry.seq
      }
    } else if (mut.op === 'resolve') {
      const existing = this.entriesById.get(mut.entryId)
      if (existing) {
        existing.resolved = true
        existing.resolvedBy = mut.resolvedBy
        if (mut.resolutionNote !== undefined) existing.resolutionNote = mut.resolutionNote
        existing.resolvedAt = mut.resolvedAt
      }
    }
  }

  getCorruptLineCount(): number {
    return this.corruptLineCount
  }

  getMaxObservedSeq(): number {
    return this.maxObservedSeq
  }

  getUnresolvedCount(): number {
    let count = 0
    for (const entry of this.entriesById.values()) {
      if (!entry.resolved) count += 1
    }
    return count
  }

  getEntry(entryId: string): BlackboardEntry | undefined {
    this.assertLoaded()
    const found = this.entriesById.get(entryId)
    return found ? structuredClone(found) : undefined
  }

  async post(
    input: PostBlackboardInput,
    seq: number,
    signal?: AbortSignal
  ): Promise<BlackboardEntry> {
    this.assertLoaded()
    assertNotAborted(signal)

    const author = input.author?.trim()
    const title = input.title?.trim()
    const body = input.body?.trim()
    if (!author) throw new BrainError('VALIDATION_ERROR', 'Blackboard entry requires author.')
    if (!title) throw new BrainError('VALIDATION_ERROR', 'Blackboard entry requires title.')
    if (!body) throw new BrainError('VALIDATION_ERROR', 'Blackboard entry requires body.')

    const fileRefs = Array.from(
      new Set((input.fileRefs ?? []).map((p) => normalizeRelPath(p)))
    ).sort()

    const entry: BlackboardEntry = {
      id: `bb_${seq}_${randomBytes(3).toString('hex')}`,
      seq,
      ...(input.taskId?.trim() ? { taskId: input.taskId.trim() } : {}),
      author,
      kind: input.kind,
      severity: input.severity ?? 'info',
      title,
      body: normalizeLf(body),
      fileRefs,
      resolved: false,
      ts: new Date().toISOString()
    }

    const mut: BlackboardMutation = { op: 'post', entry }
    await appendJsonlLine(this.storePath, mut, signal)
    this.applyMutation(mut)
    return structuredClone(entry)
  }

  async resolve(
    entryId: string,
    resolvedBy: string,
    resolutionNote?: string,
    signal?: AbortSignal
  ): Promise<BlackboardEntry> {
    this.assertLoaded()
    assertNotAborted(signal)
    const existing = this.entriesById.get(entryId)
    if (!existing) {
      throw new BrainError('NOT_FOUND', `Blackboard entry not found: "${entryId}"`)
    }
    const cleanResolver = resolvedBy.trim()
    if (!cleanResolver) {
      throw new BrainError('VALIDATION_ERROR', 'resolve() requires a non-empty resolvedBy.')
    }

    const mut: BlackboardMutation = {
      op: 'resolve',
      entryId,
      resolvedBy: cleanResolver,
      ...(resolutionNote?.trim() ? { resolutionNote: resolutionNote.trim() } : {}),
      resolvedAt: new Date().toISOString()
    }
    await appendJsonlLine(this.storePath, mut, signal)
    this.applyMutation(mut)
    return structuredClone(this.entriesById.get(entryId)!)
  }

  query(options: QueryBlackboardOptions = {}): BlackboardEntry[] {
    this.assertLoaded()
    const results: BlackboardEntry[] = []
    for (const id of this.order) {
      const entry = this.entriesById.get(id)
      if (!entry) continue
      if (options.taskId !== undefined && entry.taskId !== options.taskId) continue
      if (options.kind !== undefined && entry.kind !== options.kind) continue
      if (options.unresolvedOnly && entry.resolved) continue
      results.push(structuredClone(entry))
    }
    if (options.limit !== undefined && options.limit >= 0) {
      return results.slice(-options.limit)
    }
    return results
  }
}

/**
 * Builds a tightly token-budgeted, diff-only review packet (~2K-4K tokens by default)
 * for Critic & Arbiter inspection without flooding context with full files.
 */
export async function buildCompactReviewPacket(
  options: BuildReviewPacketOptions
): Promise<CompactReviewPacket> {
  assertNotAborted(options.signal)
  const targetTokens = Math.max(512, Math.floor(options.targetTokens ?? DEFAULT_REVIEW_PACKET_TOKENS))

  const headerLines = [
    '# Diff-Only Critic/Arbiter Review Packet',
    `- Task: ${options.task.id} — ${options.task.title}`,
    `- Owned Files: ${options.task.ownedFiles.join(', ') || '(none)'}`,
    `- Contract Refs: ${options.task.contractRefs.join(', ') || '(none)'}`,
    `- Changed Files (${options.changedFiles.length}): ${options.changedFiles.join(', ') || '(none)'}`,
    `- Deterministic Gate: ${options.gateResult.passed ? 'PASSED' : 'FAILED'} (${options.gateResult.handoverSummary})`
  ]
  const headerSection = headerLines.join('\n')

  // Optional frozen contracts snippet (capped to <= 20% of review packet budget).
  let contractSection = ''
  if (options.frozenContractFiles && options.frozenContractFiles.length > 0) {
    const contractBudget = Math.floor(targetTokens * 0.2)
    const parts: string[] = ['## Frozen Contract Excerpts']
    for (const rawFile of options.frozenContractFiles) {
      assertNotAborted(options.signal)
      const resolved = await resolveJailedPath(options.workspaceRoot, rawFile, {
        signal: options.signal
      })
      if (isSensitiveRelPath(resolved.relPath)) {
        throw new BrainError(
          'JAIL_VIOLATION',
          `Refusing to embed sensitive file in review packet: "${resolved.relPath}"`
        )
      }
      const content = normalizeLf(await readFile(resolved.absPath, 'utf8')).trimEnd()
      parts.push(`### ${resolved.relPath}\n${content}`)
    }
    const fitted = truncateTextToTokens(parts.join('\n\n'), contractBudget)
    contractSection = fitted.text
  }

  // Optional relevant blackboard findings/decisions (capped to <= 20% of budget).
  let blackboardSection = ''
  let blackboardEntriesIncluded = 0
  const relevantEntries = (options.blackboardEntries ?? []).filter(
    (e) => !e.resolved && (e.taskId === undefined || e.taskId === options.task.id)
  )
  if (relevantEntries.length > 0) {
    const bbBudget = Math.floor(targetTokens * 0.2)
    const lines = ['## Active Blackboard Context']
    let used = estimateTokens(lines[0]!)
    for (let i = relevantEntries.length - 1; i >= 0; i -= 1) {
      const entry = relevantEntries[i]!
      const line = `- [${entry.kind}|${entry.severity}] ${entry.title}: ${entry.body.replace(/\s+/g, ' ').slice(0, 220)}`
      const cost = estimateTokens(line)
      if (used + cost > bbBudget) break
      lines.push(line)
      used += cost
      blackboardEntriesIncluded += 1
    }
    if (blackboardEntriesIncluded > 0) {
      blackboardSection = lines.join('\n')
    }
  }

  const fixedParts = [headerSection]
  if (contractSection) fixedParts.push(contractSection)
  if (blackboardSection) fixedParts.push(blackboardSection)
  const fixedText = fixedParts.join('\n\n')
  const fixedTokens = estimateTokens(fixedText)

  // Fit git diff strictly inside remaining packet budget.
  const diffHeader = '## Compact Git Diff'
  const diffBudget = Math.max(64, targetTokens - fixedTokens - estimateTokens(diffHeader) - 6)
  const cleanDiff = normalizeLf(options.diffText).trim()
  const fittedDiff = cleanDiff
    ? truncateTextToTokens(cleanDiff, diffBudget, '\n...[diff truncated at review budget]')
    : { text: '(no diff content)', truncated: false }

  const diffSection = `${diffHeader}\n\`\`\`diff\n${fittedDiff.text}\n\`\`\``
  const rawMarkdown = `${fixedText}\n\n${diffSection}\n`
  const fittedFull = truncateTextToTokens(rawMarkdown, targetTokens)
  const markdown = fittedFull.text.endsWith('\n') ? fittedFull.text : `${fittedFull.text}\n`

  return {
    taskId: options.task.id,
    targetTokens,
    estimatedTokens: estimateTokens(markdown),
    truncated: fittedDiff.truncated || fittedFull.truncated,
    changedFiles: [...options.changedFiles],
    diffIncludedTokens: estimateTokens(fittedDiff.text),
    blackboardEntriesIncluded,
    gatePassed: options.gateResult.passed,
    markdown,
    sha256: computeSha256(markdown)
  }
}

export interface RunCriticArbiterOptions {
  workspaceRoot: string
  task: PersistedTaskRecord
  blackboard: SwarmBlackboard
  allocateSeq: () => number
  getGateResult: (signal?: AbortSignal) => Promise<DeterministicGateResult>
  getDiffForPacket: (
    signal?: AbortSignal
  ) => Promise<{ diffText: string; changedFiles: string[] }>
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

/**
 * Executes the Gate-First Critic & Arbiter review loop:
 * 1. Runs/verifies the 0-LLM deterministic gate first; if it fails, wakes 0 LLMs and returns gate_failed.
 * 2. Compiles a compact diff-only review packet (~2K-4K tokens).
 * 3. Runs Critic (and Arbiter when escalated/requested/alwaysRunArbiter) and logs all rulings on SwarmBlackboard.
 */
export async function executeCriticArbiterLoop(
  options: RunCriticArbiterOptions
): Promise<CriticArbiterLoopResult> {
  assertNotAborted(options.signal)

  const maxRounds = Math.max(1, Math.floor(options.maxRounds ?? 2))
  const blackboardEntryIds: string[] = []
  let llmCallsMade = 0
  let gateResult = await options.getGateResult(options.signal)

  if (!gateResult.passed) {
    const entry = await options.blackboard.post(
      {
        taskId: options.task.id,
        author: 'deterministic-gate',
        kind: 'gate_failure',
        severity: 'blocker',
        title: `Deterministic gate failed for ${options.task.id}`,
        body: gateResult.handoverSummary,
        fileRefs: gateResult.ownershipViolations
      },
      options.allocateSeq(),
      options.signal
    )
    blackboardEntryIds.push(entry.id)
    return {
      taskId: options.task.id,
      outcome: 'gate_failed',
      approved: false,
      rounds: 0,
      llmCallsMade: 0,
      gateResult,
      handoverSummary: gateResult.handoverSummary,
      blackboardEntryIds
    }
  }

  let lastPacket: CompactReviewPacket | undefined
  let lastCritic: CriticVerdict | undefined
  let lastArbiter: ArbiterRuling | undefined

  for (let round = 1; round <= maxRounds; round += 1) {
    assertNotAborted(options.signal)

    const diffData = await options.getDiffForPacket(options.signal)
    const packet = await buildCompactReviewPacket({
      workspaceRoot: options.workspaceRoot,
      task: options.task,
      gateResult,
      diffText: diffData.diffText,
      changedFiles: diffData.changedFiles,
      blackboardEntries: options.blackboard.query({ taskId: options.task.id, unresolvedOnly: true }),
      ...(options.frozenContractFiles ? { frozenContractFiles: options.frozenContractFiles } : {}),
      ...(options.targetPacketTokens !== undefined
        ? { targetTokens: options.targetPacketTokens }
        : {}),
      signal: options.signal
    })
    lastPacket = packet

    const criticVerdict = await options.critic(packet, round, options.signal)
    llmCallsMade += 1
    lastCritic = criticVerdict

    const criticEntry = await options.blackboard.post(
      {
        taskId: options.task.id,
        author: criticVerdict.reviewerId?.trim() || 'critic',
        kind: 'critic_review',
        severity: criticVerdict.decision === 'approve' ? 'info' : 'warning',
        title: `Critic round ${round}: ${criticVerdict.decision}`,
        body: criticVerdict.summary,
        fileRefs: diffData.changedFiles
      },
      options.allocateSeq(),
      options.signal
    )
    blackboardEntryIds.push(criticEntry.id)

    for (const finding of criticVerdict.findings ?? []) {
      const fEntry = await options.blackboard.post(
        {
          taskId: options.task.id,
          author: criticVerdict.reviewerId?.trim() || 'critic',
          kind: 'finding',
          severity: finding.severity,
          title: finding.title,
          body: finding.detail,
          ...(finding.fileRef ? { fileRefs: [finding.fileRef] } : {})
        },
        options.allocateSeq(),
        options.signal
      )
      blackboardEntryIds.push(fEntry.id)
    }

    if (criticVerdict.decision === 'approve' && !options.alwaysRunArbiter) {
      return {
        taskId: options.task.id,
        outcome: 'approved',
        approved: true,
        rounds: round,
        llmCallsMade,
        gateResult,
        packet,
        criticVerdict,
        handoverSummary: `Approved by Critic on round ${round}: ${criticVerdict.summary}`,
        blackboardEntryIds
      }
    }

    let arbiterRuling: ArbiterRuling | undefined
    if (options.arbiter) {
      arbiterRuling = await options.arbiter({ packet, criticVerdict, round }, options.signal)
      llmCallsMade += 1
      lastArbiter = arbiterRuling

      const arbiterEntry = await options.blackboard.post(
        {
          taskId: options.task.id,
          author: arbiterRuling.arbiterId?.trim() || 'arbiter',
          kind: 'arbiter_ruling',
          severity:
            arbiterRuling.ruling === 'approve'
              ? 'info'
              : arbiterRuling.ruling === 'reject'
                ? 'blocker'
                : 'warning',
          title: `Arbiter round ${round}: ${arbiterRuling.ruling}`,
          body: arbiterRuling.summary,
          fileRefs: diffData.changedFiles
        },
        options.allocateSeq(),
        options.signal
      )
      blackboardEntryIds.push(arbiterEntry.id)

      if (arbiterRuling.ruling === 'approve') {
        return {
          taskId: options.task.id,
          outcome: 'approved',
          approved: true,
          rounds: round,
          llmCallsMade,
          gateResult,
          packet,
          criticVerdict,
          arbiterRuling,
          handoverSummary: `Approved by Arbiter on round ${round}: ${arbiterRuling.summary}`,
          blackboardEntryIds
        }
      }

      if (arbiterRuling.ruling === 'reject') {
        return {
          taskId: options.task.id,
          outcome: 'rejected',
          approved: false,
          rounds: round,
          llmCallsMade,
          gateResult,
          packet,
          criticVerdict,
          arbiterRuling,
          handoverSummary: `Rejected by Arbiter on round ${round}: ${arbiterRuling.summary}`,
          blackboardEntryIds
        }
      }
    }

    const requiredFixes = [
      ...(arbiterRuling?.requiredFixes ?? []),
      ...(criticVerdict.findings
        ?.filter((f) => f.severity !== 'info')
        .map((f) => `${f.title}: ${f.detail}`) ?? [])
    ]

    if (round < maxRounds && options.onRevisionRequested) {
      const shouldContinue = await options.onRevisionRequested(
        {
          round,
          packet,
          criticVerdict,
          ...(arbiterRuling ? { arbiterRuling } : {}),
          requiredFixes
        },
        options.signal
      )
      if (shouldContinue === false) {
        return {
          taskId: options.task.id,
          outcome: 'changes_requested',
          approved: false,
          rounds: round,
          llmCallsMade,
          gateResult,
          packet,
          criticVerdict,
          ...(arbiterRuling ? { arbiterRuling } : {}),
          handoverSummary: arbiterRuling?.summary || criticVerdict.summary,
          blackboardEntryIds
        }
      }

      // Re-verify deterministic gate before waking Critic again!
      gateResult = await options.getGateResult(options.signal)
      if (!gateResult.passed) {
        const failEntry = await options.blackboard.post(
          {
            taskId: options.task.id,
            author: 'deterministic-gate',
            kind: 'gate_failure',
            severity: 'blocker',
            title: `Deterministic gate failed after revision ${round} for ${options.task.id}`,
            body: gateResult.handoverSummary,
            fileRefs: gateResult.ownershipViolations
          },
          options.allocateSeq(),
          options.signal
        )
        blackboardEntryIds.push(failEntry.id)
        return {
          taskId: options.task.id,
          outcome: 'gate_failed',
          approved: false,
          rounds: round,
          llmCallsMade,
          gateResult,
          packet,
          criticVerdict,
          ...(arbiterRuling ? { arbiterRuling } : {}),
          handoverSummary: gateResult.handoverSummary,
          blackboardEntryIds
        }
      }
      continue
    }

    return {
      taskId: options.task.id,
      outcome: 'changes_requested',
      approved: false,
      rounds: round,
      llmCallsMade,
      gateResult,
      packet,
      criticVerdict,
      ...(arbiterRuling ? { arbiterRuling } : {}),
      handoverSummary:
        requiredFixes.length > 0
          ? `${arbiterRuling?.summary || criticVerdict.summary} | Fixes: ${requiredFixes.join('; ')}`
          : arbiterRuling?.summary || criticVerdict.summary,
      blackboardEntryIds
    }
  }

  return {
    taskId: options.task.id,
    outcome: 'changes_requested',
    approved: false,
    rounds: maxRounds,
    llmCallsMade,
    gateResult,
    ...(lastPacket ? { packet: lastPacket } : {}),
    ...(lastCritic ? { criticVerdict: lastCritic } : {}),
    ...(lastArbiter ? { arbiterRuling: lastArbiter } : {}),
    handoverSummary: lastArbiter?.summary || lastCritic?.summary || 'Review exhausted maxRounds.',
    blackboardEntryIds
  }
}
