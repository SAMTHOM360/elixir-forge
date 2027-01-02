import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { appendJsonlLine, readJsonlSafe } from '../storage/atomic-jsonl.js'
import {
  assertNotAborted,
  BrainError,
  type FactConfidence,
  type RecordFactInput,
  type TemporalFact,
  type TemporalFactKind
} from '../types/contracts.js'

type LedgerMutation =
  | { op: 'record'; fact: TemporalFact }
  | { op: 'supersede'; targetId: string; invalidatedAtSeq: number; newFact: TemporalFact }
  | { op: 'invalidate'; targetId: string; invalidatedAtSeq: number; reason: string }

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'for', 'to', 'of', 'in', 'on', 'with', 'is', 'are', 'be',
  'this', 'that', 'it', 'by', 'as', 'at', 'from', 'we', 'our', 'all', 'use', 'using'
])

function tokenizeForConflict(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
  return new Set(words)
}

export interface ConflictCandidate {
  fact: TemporalFact
  sharedTerms: string[]
  score: number
}

export class BiTemporalLedger {
  private readonly ledgerPath: string
  private readonly factsById = new Map<string, TemporalFact>()
  private readonly order: string[] = []
  private maxObservedSeq = 0
  private corruptLineCount = 0
  private loaded = false

  constructor(brainDir: string) {
    this.ledgerPath = path.join(brainDir, 'ledger.jsonl')
  }

  async load(
    onCorruptLine?: (info: { file: string; lineNumber: number; error: string }) => void,
    signal?: AbortSignal
  ): Promise<void> {
    assertNotAborted(signal)
    const res = await readJsonlSafe<LedgerMutation>(this.ledgerPath, signal)
    this.factsById.clear()
    this.order.length = 0
    this.maxObservedSeq = 0
    this.corruptLineCount = res.corruptLines.length

    for (const bad of res.corruptLines) {
      onCorruptLine?.({ file: this.ledgerPath, lineNumber: bad.lineNumber, error: bad.error })
    }

    for (const mut of res.records) {
      this.applyMutation(mut)
    }
    this.loaded = true
  }

  private applyMutation(mut: LedgerMutation): void {
    if (!mut || typeof mut !== 'object') return
    if (mut.op === 'record' && mut.fact) {
      this.factsById.set(mut.fact.id, structuredClone(mut.fact))
      if (!this.order.includes(mut.fact.id)) this.order.push(mut.fact.id)
      this.maxObservedSeq = Math.max(this.maxObservedSeq, mut.fact.validFromSeq)
    } else if (mut.op === 'supersede' && mut.newFact) {
      const oldFact = this.factsById.get(mut.targetId)
      if (oldFact) {
        oldFact.invalidatedAtSeq = mut.invalidatedAtSeq
        oldFact.supersededBy = mut.newFact.id
      }
      this.factsById.set(mut.newFact.id, structuredClone(mut.newFact))
      if (!this.order.includes(mut.newFact.id)) this.order.push(mut.newFact.id)
      this.maxObservedSeq = Math.max(
        this.maxObservedSeq,
        mut.invalidatedAtSeq,
        mut.newFact.validFromSeq
      )
    } else if (mut.op === 'invalidate') {
      const target = this.factsById.get(mut.targetId)
      if (target) {
        target.invalidatedAtSeq = mut.invalidatedAtSeq
      }
      this.maxObservedSeq = Math.max(this.maxObservedSeq, mut.invalidatedAtSeq)
    }
  }

  private assertLoaded(): void {
    if (!this.loaded) {
      throw new BrainError('NOT_INITIALIZED', 'BiTemporalLedger must be loaded before use.')
    }
  }

  getMaxObservedSeq(): number {
    return this.maxObservedSeq
  }

  getCorruptLineCount(): number {
    return this.corruptLineCount
  }

  getTotalCount(): number {
    return this.factsById.size
  }

  getActiveCount(): number {
    let count = 0
    for (const fact of this.factsById.values()) {
      if (fact.invalidatedAtSeq === undefined) count += 1
    }
    return count
  }

  private buildFact(input: RecordFactInput, seq: number): TemporalFact {
    const text = input.text?.trim()
    const reason = input.reason?.trim()
    const sourceModel = input.sourceModel?.trim()
    if (!text) throw new BrainError('VALIDATION_ERROR', 'Fact text cannot be empty.')
    if (!reason) throw new BrainError('VALIDATION_ERROR', 'Fact reason cannot be empty.')
    if (!sourceModel) throw new BrainError('VALIDATION_ERROR', 'Fact sourceModel is required.')

    const tags = Array.from(
      new Set((input.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))
    )

    return {
      id: `fact_${seq}_${randomBytes(3).toString('hex')}`,
      kind: input.kind,
      text,
      reason,
      confidence: input.confidence ?? 'proposed',
      validFromSeq: seq,
      sourceModel,
      ...(tags.length > 0 ? { tags } : {}),
      ts: new Date().toISOString()
    }
  }

  async recordFact(
    input: RecordFactInput,
    seq: number,
    signal?: AbortSignal
  ): Promise<TemporalFact> {
    this.assertLoaded()
    assertNotAborted(signal)
    const fact = this.buildFact(input, seq)
    const mut: LedgerMutation = { op: 'record', fact }
    await appendJsonlLine(this.ledgerPath, mut, signal)
    this.applyMutation(mut)
    return structuredClone(fact)
  }

  async supersede(
    targetId: string,
    replacement: RecordFactInput,
    seq: number,
    signal?: AbortSignal
  ): Promise<{ oldFact: TemporalFact; newFact: TemporalFact }> {
    this.assertLoaded()
    assertNotAborted(signal)

    const existing = this.factsById.get(targetId)
    if (!existing) {
      throw new BrainError('NOT_FOUND', `Cannot supersede missing fact "${targetId}"`) 
    }
    if (existing.invalidatedAtSeq !== undefined) {
      throw new BrainError(
        'CONFLICT',
        `Fact "${targetId}" is already invalidated (at seq ${existing.invalidatedAtSeq}).`
      )
    }

    const newFact = this.buildFact(
      {
        ...replacement,
        tags: replacement.tags ?? existing.tags
      },
      seq
    )
    const mut: LedgerMutation = {
      op: 'supersede',
      targetId,
      invalidatedAtSeq: seq,
      newFact
    }
    await appendJsonlLine(this.ledgerPath, mut, signal)
    this.applyMutation(mut)

    const updatedOld = this.factsById.get(targetId)!
    return {
      oldFact: structuredClone(updatedOld),
      newFact: structuredClone(newFact)
    }
  }

  async invalidate(
    targetId: string,
    reason: string,
    seq: number,
    signal?: AbortSignal
  ): Promise<TemporalFact> {
    this.assertLoaded()
    assertNotAborted(signal)

    const existing = this.factsById.get(targetId)
    if (!existing) {
      throw new BrainError('NOT_FOUND', `Cannot invalidate missing fact "${targetId}"`) 
    }
    if (existing.invalidatedAtSeq !== undefined) {
      throw new BrainError(
        'CONFLICT',
        `Fact "${targetId}" is already invalidated (at seq ${existing.invalidatedAtSeq}).`
      )
    }
    const cleanReason = reason.trim()
    if (!cleanReason) {
      throw new BrainError('VALIDATION_ERROR', 'Invalidation reason cannot be empty.')
    }

    const mut: LedgerMutation = {
      op: 'invalidate',
      targetId,
      invalidatedAtSeq: seq,
      reason: cleanReason
    }
    await appendJsonlLine(this.ledgerPath, mut, signal)
    this.applyMutation(mut)
    return structuredClone(this.factsById.get(targetId)!)
  }

  getFact(id: string): TemporalFact | undefined {
    this.assertLoaded()
    const found = this.factsById.get(id)
    return found ? structuredClone(found) : undefined
  }

  /**
   * Returns currently active facts, or facts that were valid at a historical `asOfSeq`.
   */
  getActiveFacts(options?: {
    kind?: TemporalFactKind
    confidence?: FactConfidence
    tag?: string
    asOfSeq?: number
  }): TemporalFact[] {
    this.assertLoaded()
    const tagFilter = options?.tag?.trim().toLowerCase()
    const asOf = options?.asOfSeq
    const results: TemporalFact[] = []

    for (const id of this.order) {
      const fact = this.factsById.get(id)
      if (!fact) continue
      if (asOf !== undefined) {
        if (fact.validFromSeq > asOf) continue
        if (fact.invalidatedAtSeq !== undefined && fact.invalidatedAtSeq <= asOf) continue
      } else if (fact.invalidatedAtSeq !== undefined) {
        continue
      }
      if (options?.kind && fact.kind !== options.kind) continue
      if (options?.confidence && fact.confidence !== options.confidence) continue
      if (tagFilter && !(fact.tags ?? []).includes(tagFilter)) continue
      results.push(structuredClone(fact))
    }

    return results
  }

  /** Returns the chronological supersede lineage containing `factId` (oldest -> newest). */
  getFactHistory(factId: string): TemporalFact[] {
    this.assertLoaded()
    if (!this.factsById.has(factId)) return []

    // Walk backwards to root ancestor.
    const prevMap = new Map<string, string>()
    for (const fact of this.factsById.values()) {
      if (fact.supersededBy) {
        prevMap.set(fact.supersededBy, fact.id)
      }
    }

    let rootId = factId
    const visitedBack = new Set<string>([rootId])
    while (prevMap.has(rootId)) {
      const parent = prevMap.get(rootId)!
      if (visitedBack.has(parent)) break
      visitedBack.add(parent)
      rootId = parent
    }

    const chain: TemporalFact[] = []
    const visitedForward = new Set<string>()
    let cursor: string | undefined = rootId
    while (cursor && !visitedForward.has(cursor)) {
      visitedForward.add(cursor)
      const node = this.factsById.get(cursor)
      if (!node) break
      chain.push(structuredClone(node))
      cursor = node.supersededBy
    }
    return chain
  }

  /**
   * Deterministic zero-AI conflict scan against currently active facts.
   * Flags active facts that share significant domain terms or tags with `candidateText`
   * so callers can supersede instead of accumulating silent contradictions.
   */
  findPotentialConflicts(candidateText: string, candidateTags?: string[]): ConflictCandidate[] {
    this.assertLoaded()
    const candidateTerms = tokenizeForConflict(candidateText)
    const tagSet = new Set((candidateTags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))
    const matches: ConflictCandidate[] = []

    for (const fact of this.getActiveFacts()) {
      const factTerms = tokenizeForConflict(fact.text)
      const sharedTerms: string[] = []
      for (const term of candidateTerms) {
        if (factTerms.has(term)) sharedTerms.push(term)
      }
      let sharedTagCount = 0
      for (const tag of fact.tags ?? []) {
        if (tagSet.has(tag)) sharedTagCount += 1
      }

      const unionSize = new Set([...candidateTerms, ...factTerms]).size
      const jaccard = unionSize > 0 ? sharedTerms.length / unionSize : 0
      const score = jaccard + sharedTagCount * 0.25
      if (sharedTerms.length >= 2 || sharedTagCount > 0 || jaccard >= 0.3) {
        matches.push({ fact, sharedTerms, score })
      }
    }

    return matches.sort((a, b) => b.score - a.score)
  }
}
