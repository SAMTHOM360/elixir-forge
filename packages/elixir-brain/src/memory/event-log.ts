import path from 'node:path'
import { appendJsonlLine, readJsonlSafe } from '../storage/atomic-jsonl.js'
import {
  assertNotAborted,
  BrainError,
  type ProviderMetaEnvelope,
  type RecordEventInput,
  type SourceEngine,
  type UnifiedEvent
} from '../types/contracts.js'

export interface CompiledTurn {
  seq: number
  kind: UnifiedEvent['kind']
  sourceEngine: SourceEngine
  payload: Record<string, unknown>
  providerMeta?: ProviderMetaEnvelope
  strippedProviderMeta: boolean
  ts: string
}

export function inferModelFamily(vendor: string, model: string): string {
  const v = vendor.trim().toLowerCase()
  const m = model.trim().toLowerCase()
  if (v === 'google' || v === 'gemini' || m.includes('gemini')) {
    const match = m.match(/gemini-(\d+(?:\.\d+)?)/)
    return match?.[1] ? `gemini-${match[1]}` : 'gemini'
  }
  if (v === 'anthropic' || m.includes('claude')) {
    const match = m.match(/claude-(?:[a-z]+-)?(\d+(?:\.\d+)?)/)
    return match?.[1] ? `claude-${match[1]}` : 'claude'
  }
  if (v === 'openai' || m.startsWith('gpt-') || /^o\d/.test(m)) {
    const match = m.match(/(gpt-\d+(?:\.\d+)?|o\d+)/)
    return match?.[1] ?? 'openai'
  }
  return `${v}:${m}`
}

export function isProviderMetaCompatible(
  meta: ProviderMetaEnvelope,
  target: SourceEngine
): boolean {
  const targetVendor = target.vendor.trim().toLowerCase()
  const metaVendor = meta.vendor.trim().toLowerCase()
  if (targetVendor !== metaVendor) return false

  const targetFamily = (target.modelFamily ?? inferModelFamily(target.vendor, target.model))
    .trim()
    .toLowerCase()
  const metaFamily = meta.modelFamily.trim().toLowerCase()
  return targetFamily === metaFamily
}

export class CanonicalEventLog {
  private readonly logPath: string
  private events: UnifiedEvent[] = []
  private latestSeq = 0
  private corruptLineCount = 0
  private loaded = false

  constructor(brainDir: string) {
    this.logPath = path.join(brainDir, 'events.jsonl')
  }

  async load(
    onCorruptLine?: (info: { file: string; lineNumber: number; error: string }) => void,
    signal?: AbortSignal
  ): Promise<void> {
    assertNotAborted(signal)
    const res = await readJsonlSafe<UnifiedEvent>(this.logPath, signal)
    this.events = []
    this.latestSeq = 0
    this.corruptLineCount = res.corruptLines.length

    for (const bad of res.corruptLines) {
      onCorruptLine?.({ file: this.logPath, lineNumber: bad.lineNumber, error: bad.error })
    }

    for (const ev of res.records) {
      if (typeof ev.seq !== 'number' || !Number.isFinite(ev.seq)) continue
      this.events.push(ev)
      if (ev.seq > this.latestSeq) this.latestSeq = ev.seq
    }
    this.loaded = true
  }

  private assertLoaded(): void {
    if (!this.loaded) {
      throw new BrainError('NOT_INITIALIZED', 'CanonicalEventLog must be loaded before use.')
    }
  }

  getLatestSeq(): number {
    return this.latestSeq
  }

  /** Allocates the next monotonic sequence number (used across events, ledger, and freshness). */
  allocateSeq(minSeq?: number): number {
    this.assertLoaded()
    const base = typeof minSeq === 'number' && minSeq > this.latestSeq ? minSeq : this.latestSeq
    this.latestSeq = base + 1
    return this.latestSeq
  }

  /** Ensures latestSeq stays ahead of any externally loaded seq (e.g. ledger mutations). */
  syncMinSeq(seq: number): void {
    if (seq > this.latestSeq) {
      this.latestSeq = seq
    }
  }

  getCorruptLineCount(): number {
    return this.corruptLineCount
  }

  getCount(): number {
    return this.events.length
  }

  async append(input: RecordEventInput, signal?: AbortSignal): Promise<UnifiedEvent> {
    this.assertLoaded()
    assertNotAborted(signal)

    if (!input.sourceEngine?.vendor?.trim() || !input.sourceEngine?.model?.trim()) {
      throw new BrainError('VALIDATION_ERROR', 'Event sourceEngine.vendor and model are required.')
    }

    const seq = this.allocateSeq()
    const normalizedSource: SourceEngine = {
      vendor: input.sourceEngine.vendor.trim(),
      model: input.sourceEngine.model.trim(),
      modelFamily:
        input.sourceEngine.modelFamily?.trim() ||
        inferModelFamily(input.sourceEngine.vendor, input.sourceEngine.model)
    }

    const event: UnifiedEvent = {
      seq,
      kind: input.kind,
      sourceEngine: normalizedSource,
      ...(input.providerMeta ? { providerMeta: structuredClone(input.providerMeta) } : {}),
      payload: structuredClone(input.payload),
      ts: input.ts ?? new Date().toISOString()
    }

    await appendJsonlLine(this.logPath, event, signal)
    this.events.push(event)
    return structuredClone(event)
  }

  getRange(fromSeq = 1, toSeq = Number.MAX_SAFE_INTEGER): UnifiedEvent[] {
    this.assertLoaded()
    return this.events
      .filter((e) => e.seq >= fromSeq && e.seq <= toSeq)
      .map((e) => structuredClone(e))
  }

  getRecent(limit = 20): UnifiedEvent[] {
    this.assertLoaded()
    if (limit <= 0) return []
    return this.events.slice(-limit).map((e) => structuredClone(e))
  }

  /**
   * Compiles canonical turns for a target vendor/model.
   * Automatically strips incompatible opaque vendor providerMeta (e.g. thoughtSignatures)
   * when switching across vendors or incompatible model families.
   */
  compileForEngine(
    targetEngine: SourceEngine,
    options?: { limit?: number; fromSeq?: number }
  ): CompiledTurn[] {
    this.assertLoaded()
    const fromSeq = options?.fromSeq ?? 1
    let slice = this.events.filter((e) => e.seq >= fromSeq)
    if (options?.limit && options.limit > 0) {
      slice = slice.slice(-options.limit)
    }

    return slice.map((ev) => {
      if (!ev.providerMeta) {
        return {
          seq: ev.seq,
          kind: ev.kind,
          sourceEngine: structuredClone(ev.sourceEngine),
          payload: structuredClone(ev.payload),
          strippedProviderMeta: false,
          ts: ev.ts
        }
      }

      const compatible = isProviderMetaCompatible(ev.providerMeta, targetEngine)
      return {
        seq: ev.seq,
        kind: ev.kind,
        sourceEngine: structuredClone(ev.sourceEngine),
        payload: structuredClone(ev.payload),
        ...(compatible ? { providerMeta: structuredClone(ev.providerMeta) } : {}),
        strippedProviderMeta: !compatible,
        ts: ev.ts
      }
    })
  }
}
