import { inferModelFamily, isProviderMetaCompatible, type CompiledTurn } from '../memory/event-log.js'
import { BrainError, type SourceEngine } from '../types/contracts.js'
import type { CompiledContext } from './context-compiler.js'

export type VendorAdapterTarget = 'gemini' | 'claude' | 'openai'

export interface VendorFormatOptions {
  systemText?: string
  volatileStateText?: string
  cacheControl?: boolean
}

export type GeminiPart =
  | { text: string; thought?: boolean; thoughtSignature?: string }
  | { functionCall: { name: string; args: Record<string, unknown> }; thoughtSignature?: string }
  | { functionResponse: { name: string; response: Record<string, unknown> } }

export interface GeminiContent {
  role: 'user' | 'model'
  parts: GeminiPart[]
}

export interface GeminiRequestPayload {
  model: string
  systemInstruction?: { parts: Array<{ text: string }> }
  contents: GeminiContent[]
}

export type ClaudeContentBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string; signature: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean }

export interface ClaudeMessage {
  role: 'user' | 'assistant'
  content: ClaudeContentBlock[]
}

export interface ClaudeSystemBlock {
  type: 'text'
  text: string
  cache_control?: { type: 'ephemeral' }
}

export interface ClaudeRequestPayload {
  model: string
  system?: ClaudeSystemBlock[]
  messages: ClaudeMessage[]
}

export interface OpenAIToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}

export type OpenAIMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: OpenAIToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

export interface OpenAIRequestPayload {
  model: string
  messages: OpenAIMessage[]
}

export interface VendorFormattedPayload<
  TPayload = GeminiRequestPayload | ClaudeRequestPayload | OpenAIRequestPayload,
  TVendor extends VendorAdapterTarget = VendorAdapterTarget
> {
  vendor: TVendor
  targetEngine: SourceEngine
  prefixSha256?: string
  cacheControlApplied: boolean
  strippedTurnSeqs: number[]
  preservedTurnSeqs: number[]
  payload: TPayload
}

export type AnyVendorFormattedPayload =
  | VendorFormattedPayload<GeminiRequestPayload, 'gemini'>
  | VendorFormattedPayload<ClaudeRequestPayload, 'claude'>
  | VendorFormattedPayload<OpenAIRequestPayload, 'openai'>

const OPAQUE_REASONING_KEYS = new Set([
  'thoughtsignature',
  'thought_signature',
  'thoughtsignatures',
  'thought_signatures',
  'thinkingsignature',
  'thinking_signature',
  'reasoningsignature',
  'reasoning_signature',
  'encrypted_content'
])

function isCompiledContext(input: CompiledContext | CompiledTurn[]): input is CompiledContext {
  return !Array.isArray(input)
}

function validateTargetEngine(engine: SourceEngine | undefined): SourceEngine {
  const vendor = engine?.vendor?.trim()
  const model = engine?.model?.trim()
  if (!vendor || !model) {
    throw new BrainError(
      'VALIDATION_ERROR',
      'Vendor adapter requires targetEngine.vendor and targetEngine.model.'
    )
  }
  return {
    vendor,
    model,
    ...(engine?.modelFamily?.trim() ? { modelFamily: engine.modelFamily.trim() } : {})
  }
}

export function resolveVendorTarget(
  engine: SourceEngine,
  explicit?: VendorAdapterTarget
): VendorAdapterTarget {
  if (explicit) return explicit
  const v = engine.vendor.trim().toLowerCase()
  const m = engine.model.trim().toLowerCase()
  if (v === 'google' || v === 'gemini' || (v !== 'openrouter' && m.includes('gemini'))) {
    return 'gemini'
  }
  if (v === 'anthropic' || v === 'claude' || (v !== 'openrouter' && m.includes('claude'))) {
    return 'claude'
  }
  return 'openai'
}

function stripOpaqueReasoningDeep(value: unknown): { cleaned: unknown; removed: boolean } {
  if (Array.isArray(value)) {
    let removed = false
    const cleaned = value.map((item) => {
      const res = stripOpaqueReasoningDeep(item)
      if (res.removed) removed = true
      return res.cleaned
    })
    return { cleaned, removed }
  }
  if (value && typeof value === 'object') {
    let removed = false
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (OPAQUE_REASONING_KEYS.has(k.toLowerCase())) {
        removed = true
        continue
      }
      const nested = stripOpaqueReasoningDeep(v)
      if (nested.removed) removed = true
      out[k] = nested.cleaned
    }
    return { cleaned: out, removed }
  }
  return { cleaned: value, removed: false }
}

function areSourceAndTargetCompatible(source: SourceEngine, target: SourceEngine): boolean {
  const sVendor = source.vendor.trim().toLowerCase()
  const tVendor = target.vendor.trim().toLowerCase()
  if (sVendor !== tVendor) return false
  const sFamily = (source.modelFamily ?? inferModelFamily(source.vendor, source.model))
    .trim()
    .toLowerCase()
  const tFamily = (target.modelFamily ?? inferModelFamily(target.vendor, target.model))
    .trim()
    .toLowerCase()
  return sFamily === tFamily
}

export function sanitizePayloadForTarget(
  payload: Record<string, unknown>,
  compatible: boolean
): { payload: Record<string, unknown>; stripped: boolean } {
  const cloned = structuredClone(payload ?? {})
  if (compatible) {
    return { payload: cloned, stripped: false }
  }
  const res = stripOpaqueReasoningDeep(cloned)
  return {
    payload: (res.cleaned as Record<string, unknown>) ?? {},
    stripped: res.removed
  }
}

interface NormalizedTurnForVendor {
  turn: CompiledTurn
  payload: Record<string, unknown>
  compatibleOpaque?: Record<string, unknown>
  stripped: boolean
}

function normalizeTurns(
  turns: CompiledTurn[],
  effectiveTarget: SourceEngine,
  expectedAdapterVendor: VendorAdapterTarget
): { normalized: NormalizedTurnForVendor[]; strippedSeqs: number[]; preservedSeqs: number[] } {
  const normalized: NormalizedTurnForVendor[] = []
  const strippedSeqs: number[] = []
  const preservedSeqs: number[] = []

  for (const turn of turns) {
    const meta = turn.providerMeta
    const metaIsCompatible =
      Boolean(meta) &&
      !turn.strippedProviderMeta &&
      isProviderMetaCompatible(meta!, effectiveTarget) &&
      resolveVendorTarget({ vendor: meta!.vendor, model: meta!.modelFamily }) ===
        expectedAdapterVendor

    const sourceIsCompatible =
      areSourceAndTargetCompatible(turn.sourceEngine, effectiveTarget) &&
      resolveVendorTarget(turn.sourceEngine) === expectedAdapterVendor

    const sanitized = sanitizePayloadForTarget(turn.payload ?? {}, sourceIsCompatible)
    const hadIncompatibleMeta = Boolean(meta) && !metaIsCompatible
    const stripped = Boolean(turn.strippedProviderMeta || hadIncompatibleMeta || sanitized.stripped)

    if (stripped) {
      strippedSeqs.push(turn.seq)
    } else if (metaIsCompatible && meta?.opaque) {
      preservedSeqs.push(turn.seq)
    }

    normalized.push({
      turn,
      payload: sanitized.payload,
      ...(metaIsCompatible && meta?.opaque
        ? { compatibleOpaque: structuredClone(meta.opaque) }
        : {}),
      stripped
    })
  }

  return { normalized, strippedSeqs, preservedSeqs }
}

function extractText(payload: Record<string, unknown>): string {
  if (typeof payload.text === 'string') return payload.text
  if (typeof payload.content === 'string') return payload.content
  if (typeof payload.summary === 'string') return payload.summary
  if (typeof payload.message === 'string') return payload.message
  return JSON.stringify(payload)
}

function extractObjectRecord(val: unknown): Record<string, unknown> {
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    return val as Record<string, unknown>
  }
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch {
      // Fall back to wrapped value.
    }
  }
  return val === undefined ? {} : { value: val }
}

function extractToolCallFields(
  payload: Record<string, unknown>,
  seq: number
): { id: string; name: string; args: Record<string, unknown> } {
  const id =
    typeof payload.id === 'string'
      ? payload.id
      : typeof payload.callId === 'string'
        ? payload.callId
        : `call_${seq}`
  const name =
    typeof payload.name === 'string'
      ? payload.name
      : typeof payload.toolName === 'string'
        ? payload.toolName
        : 'tool'
  const rawArgs = payload.args ?? payload.arguments ?? payload.input ?? {}
  return { id, name, args: extractObjectRecord(rawArgs) }
}

function extractToolResultFields(
  payload: Record<string, unknown>,
  seq: number
): {
  id: string
  name: string
  responseObj: Record<string, unknown>
  responseText: string
  isError: boolean
} {
  const id =
    typeof payload.id === 'string'
      ? payload.id
      : typeof payload.callId === 'string'
        ? payload.callId
        : typeof payload.toolUseId === 'string'
          ? payload.toolUseId
          : `call_${seq}`
  const name =
    typeof payload.name === 'string'
      ? payload.name
      : typeof payload.toolName === 'string'
        ? payload.toolName
        : 'tool'
  const rawResult = payload.result ?? payload.output ?? payload.content ?? payload.text ?? payload
  const responseObj =
    rawResult && typeof rawResult === 'object' && !Array.isArray(rawResult)
      ? (rawResult as Record<string, unknown>)
      : { result: rawResult }
  const responseText = typeof rawResult === 'string' ? rawResult : JSON.stringify(rawResult)
  const isError = Boolean(payload.isError ?? payload.is_error)
  return { id, name, responseObj, responseText, isError }
}

function resolveSections(
  input: CompiledContext | CompiledTurn[],
  explicitTarget: SourceEngine | undefined,
  options?: VendorFormatOptions
): {
  turns: CompiledTurn[]
  targetEngine: SourceEngine
  systemText: string
  volatileStateText: string
  prefixSha256?: string
} {
  if (isCompiledContext(input)) {
    const targetEngine = validateTargetEngine(explicitTarget ?? input.targetEngine)
    return {
      turns: input.turns,
      targetEngine,
      systemText: options?.systemText ?? input.prefix.text,
      volatileStateText: options?.volatileStateText ?? input.tail.volatileStateText,
      prefixSha256: input.prefix.sha256
    }
  }
  const targetEngine = validateTargetEngine(explicitTarget)
  return {
    turns: input,
    targetEngine,
    systemText: options?.systemText ?? '',
    volatileStateText: options?.volatileStateText ?? ''
  }
}

function appendGeminiContent(contents: GeminiContent[], role: 'user' | 'model', parts: GeminiPart[]): void {
  if (parts.length === 0) return
  const last = contents[contents.length - 1]
  if (last && last.role === role) {
    last.parts.push(...parts)
  } else {
    contents.push({ role, parts })
  }
}

export function formatGeminiPayload(
  input: CompiledContext | CompiledTurn[],
  targetEngine?: SourceEngine,
  options?: VendorFormatOptions
): VendorFormattedPayload<GeminiRequestPayload, 'gemini'> {
  const resolved = resolveSections(input, targetEngine, options)
  const { normalized, strippedSeqs, preservedSeqs } = normalizeTurns(
    resolved.turns,
    resolved.targetEngine,
    'gemini'
  )

  const contents: GeminiContent[] = []
  for (const item of normalized) {
    const { turn, payload, compatibleOpaque } = item
    const thoughtSig =
      typeof compatibleOpaque?.thoughtSignature === 'string'
        ? compatibleOpaque.thoughtSignature
        : undefined
    const thoughtText =
      typeof compatibleOpaque?.thought === 'string' ? compatibleOpaque.thought : undefined

    if (turn.kind === 'user') {
      appendGeminiContent(contents, 'user', [{ text: extractText(payload) }])
    } else if (turn.kind === 'assistant') {
      const parts: GeminiPart[] = []
      if (thoughtText) {
        parts.push({ thought: true, text: thoughtText })
      }
      parts.push({
        text: extractText(payload),
        ...(thoughtSig ? { thoughtSignature: thoughtSig } : {})
      })
      appendGeminiContent(contents, 'model', parts)
    } else if (turn.kind === 'tool_call') {
      const call = extractToolCallFields(payload, turn.seq)
      appendGeminiContent(contents, 'model', [
        {
          functionCall: { name: call.name, args: call.args },
          ...(thoughtSig ? { thoughtSignature: thoughtSig } : {})
        }
      ])
    } else if (turn.kind === 'tool_result') {
      const res = extractToolResultFields(payload, turn.seq)
      appendGeminiContent(contents, 'user', [
        {
          functionResponse: { name: res.name, response: res.responseObj }
        }
      ])
    } else {
      appendGeminiContent(contents, 'user', [{ text: `[${turn.kind}] ${extractText(payload)}` }])
    }
  }

  if (resolved.volatileStateText.trim()) {
    appendGeminiContent(contents, 'user', [{ text: resolved.volatileStateText }])
  }

  const payload: GeminiRequestPayload = {
    model: resolved.targetEngine.model,
    ...(resolved.systemText.trim()
      ? { systemInstruction: { parts: [{ text: resolved.systemText }] } }
      : {}),
    contents
  }

  return {
    vendor: 'gemini',
    targetEngine: resolved.targetEngine,
    ...(resolved.prefixSha256 ? { prefixSha256: resolved.prefixSha256 } : {}),
    cacheControlApplied: false,
    strippedTurnSeqs: strippedSeqs,
    preservedTurnSeqs: preservedSeqs,
    payload
  }
}

function appendClaudeMessage(
  messages: ClaudeMessage[],
  role: 'user' | 'assistant',
  blocks: ClaudeContentBlock[]
): void {
  if (blocks.length === 0) return
  const last = messages[messages.length - 1]
  if (last && last.role === role) {
    last.content.push(...blocks)
  } else {
    messages.push({ role, content: blocks })
  }
}

export function formatClaudePayload(
  input: CompiledContext | CompiledTurn[],
  targetEngine?: SourceEngine,
  options?: VendorFormatOptions
): VendorFormattedPayload<ClaudeRequestPayload, 'claude'> {
  const resolved = resolveSections(input, targetEngine, options)
  const { normalized, strippedSeqs, preservedSeqs } = normalizeTurns(
    resolved.turns,
    resolved.targetEngine,
    'claude'
  )

  const messages: ClaudeMessage[] = []
  for (const item of normalized) {
    const { turn, payload, compatibleOpaque } = item
    if (turn.kind === 'user') {
      appendClaudeMessage(messages, 'user', [{ type: 'text', text: extractText(payload) }])
    } else if (turn.kind === 'assistant') {
      const blocks: ClaudeContentBlock[] = []
      if (
        typeof compatibleOpaque?.thinking === 'string' &&
        typeof compatibleOpaque?.signature === 'string'
      ) {
        blocks.push({
          type: 'thinking',
          thinking: compatibleOpaque.thinking,
          signature: compatibleOpaque.signature
        })
      }
      blocks.push({ type: 'text', text: extractText(payload) })
      appendClaudeMessage(messages, 'assistant', blocks)
    } else if (turn.kind === 'tool_call') {
      const call = extractToolCallFields(payload, turn.seq)
      appendClaudeMessage(messages, 'assistant', [
        {
          type: 'tool_use',
          id: call.id,
          name: call.name,
          input: call.args
        }
      ])
    } else if (turn.kind === 'tool_result') {
      const res = extractToolResultFields(payload, turn.seq)
      appendClaudeMessage(messages, 'user', [
        {
          type: 'tool_result',
          tool_use_id: res.id,
          content: res.responseText,
          ...(res.isError ? { is_error: true } : {})
        }
      ])
    } else {
      appendClaudeMessage(messages, 'user', [
        { type: 'text', text: `[${turn.kind}] ${extractText(payload)}` }
      ])
    }
  }

  if (resolved.volatileStateText.trim()) {
    appendClaudeMessage(messages, 'user', [{ type: 'text', text: resolved.volatileStateText }])
  }

  const applyCache = options?.cacheControl !== false && Boolean(resolved.systemText.trim())
  const payload: ClaudeRequestPayload = {
    model: resolved.targetEngine.model,
    ...(resolved.systemText.trim()
      ? {
          system: [
            {
              type: 'text',
              text: resolved.systemText,
              ...(applyCache ? { cache_control: { type: 'ephemeral' } } : {})
            }
          ]
        }
      : {}),
    messages
  }

  return {
    vendor: 'claude',
    targetEngine: resolved.targetEngine,
    ...(resolved.prefixSha256 ? { prefixSha256: resolved.prefixSha256 } : {}),
    cacheControlApplied: applyCache,
    strippedTurnSeqs: strippedSeqs,
    preservedTurnSeqs: preservedSeqs,
    payload
  }
}

export function formatOpenAIPayload(
  input: CompiledContext | CompiledTurn[],
  targetEngine?: SourceEngine,
  options?: VendorFormatOptions
): VendorFormattedPayload<OpenAIRequestPayload, 'openai'> {
  const resolved = resolveSections(input, targetEngine, options)
  const { normalized, strippedSeqs, preservedSeqs } = normalizeTurns(
    resolved.turns,
    resolved.targetEngine,
    'openai'
  )

  const messages: OpenAIMessage[] = []
  if (resolved.systemText.trim()) {
    messages.push({ role: 'system', content: resolved.systemText })
  }

  for (const item of normalized) {
    const { turn, payload } = item
    if (turn.kind === 'user') {
      messages.push({ role: 'user', content: extractText(payload) })
    } else if (turn.kind === 'assistant') {
      messages.push({ role: 'assistant', content: extractText(payload) })
    } else if (turn.kind === 'tool_call') {
      const call = extractToolCallFields(payload, turn.seq)
      messages.push({
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: call.id,
            type: 'function',
            function: {
              name: call.name,
              arguments: JSON.stringify(call.args)
            }
          }
        ]
      })
    } else if (turn.kind === 'tool_result') {
      const res = extractToolResultFields(payload, turn.seq)
      messages.push({
        role: 'tool',
        tool_call_id: res.id,
        content: res.responseText
      })
    } else {
      messages.push({ role: 'user', content: `[${turn.kind}] ${extractText(payload)}` })
    }
  }

  if (resolved.volatileStateText.trim()) {
    messages.push({ role: 'user', content: resolved.volatileStateText })
  }

  return {
    vendor: 'openai',
    targetEngine: resolved.targetEngine,
    ...(resolved.prefixSha256 ? { prefixSha256: resolved.prefixSha256 } : {}),
    cacheControlApplied: false,
    strippedTurnSeqs: strippedSeqs,
    preservedTurnSeqs: preservedSeqs,
    payload: {
      model: resolved.targetEngine.model,
      messages
    }
  }
}

export function formatVendorPayload(
  input: CompiledContext | CompiledTurn[],
  targetEngine?: SourceEngine,
  options?: VendorFormatOptions & { adapter?: VendorAdapterTarget }
): AnyVendorFormattedPayload {
  const engine = validateTargetEngine(
    targetEngine ?? (isCompiledContext(input) ? input.targetEngine : undefined)
  )
  const target = resolveVendorTarget(engine, options?.adapter)
  if (target === 'gemini') {
    return formatGeminiPayload(input, engine, options)
  }
  if (target === 'claude') {
    return formatClaudePayload(input, engine, options)
  }
  return formatOpenAIPayload(input, engine, options)
}
