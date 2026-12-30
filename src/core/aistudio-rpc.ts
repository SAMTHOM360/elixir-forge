import { createHash } from 'node:crypto'

export const AISTUDIO_RPC_SERVICE_MARKER = 'MakerSuiteService/'
export const AISTUDIO_GENERATE_CONTENT_MARKER = 'MakerSuiteService/GenerateContent'
export const AISTUDIO_UPDATE_PROMPT_MARKER = 'MakerSuiteService/UpdatePrompt'

export interface ParsedGenerateContentResponse {
  ok: boolean
  text: string
  thoughts: string
  errorMessage?: string
}

export interface AiStudioNetworkSnapshot {
  isGenerating: boolean
  activeCount: number
  latestRequestId: string | null
  latestText: string
  latestThoughts: string
  latestError: string | null
  latestDigest: string | null
  lastFinishedAt: string | null
  lastSavedAt: string | null
}

/** Matches POST calls to AI Studio's internal GenerateContent RPC (ignoring CORS OPTIONS preflights). */
export function isGenerateContentPostRequest(url: string, method: string): boolean {
  return (
    method.trim().toUpperCase() === 'POST' &&
    url.includes(AISTUDIO_GENERATE_CONTENT_MARKER)
  )
}

/** Matches POST calls to AI Studio's internal UpdatePrompt RPC (ignoring CORS OPTIONS preflights). */
export function isUpdatePromptPostRequest(url: string, method: string): boolean {
  return (
    method.trim().toUpperCase() === 'POST' &&
    url.includes(AISTUDIO_UPDATE_PROMPT_MARKER)
  )
}

function stripXssiPrefix(raw: string): string {
  const trimmed = raw.trimStart()
  if (trimmed.startsWith(")]}'")) {
    const nl = trimmed.indexOf('\n')
    return nl >= 0 ? trimmed.slice(nl + 1) : ''
  }
  return trimmed
}

function extractRpcError(parsed: unknown): string | null {
  if (!parsed) return null
  if (typeof parsed === 'object' && !Array.isArray(parsed)) {
    const rec = parsed as Record<string, unknown>
    const err = rec.error
    if (err && typeof err === 'object') {
      const e = err as Record<string, unknown>
      const msg = typeof e.message === 'string' ? e.message.trim() : ''
      const code = e.code !== undefined ? `[${String(e.code)}] ` : ''
      if (msg) return `${code}${msg}`
    }
    if (typeof rec.message === 'string' && rec.message.trim()) {
      return rec.message.trim()
    }
    return null
  }
  // gRPC-web JSON+protobuf error tuple: [numericCode, "message", ...]
  if (Array.isArray(parsed) && typeof parsed[0] === 'number' && typeof parsed[1] === 'string') {
    return `[${parsed[0]}] ${parsed[1].trim()}`
  }
  return null
}

function isPartTuple(node: unknown): node is unknown[] {
  return Array.isArray(node) && node[0] === null && typeof node[1] === 'string'
}

/**
 * Parses a complete `MakerSuiteService/GenerateContent` JSON+protobuf response body
 * into clean reply text and separate reasoning/thought text, skipping empty signature parts.
 */
export function parseGenerateContentResponseBody(
  rawBody: string
): ParsedGenerateContentResponse {
  const cleaned = stripXssiPrefix(rawBody)
  if (!cleaned) {
    return { ok: false, text: '', thoughts: '', errorMessage: 'Empty GenerateContent response.' }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(cleaned)
  } catch {
    return {
      ok: false,
      text: '',
      thoughts: '',
      errorMessage: 'Failed to parse GenerateContent response JSON.'
    }
  }

  const rpcErr = extractRpcError(parsed)
  if (rpcErr) {
    return { ok: false, text: '', thoughts: '', errorMessage: rpcErr }
  }

  if (!Array.isArray(parsed)) {
    return { ok: false, text: '', thoughts: '', errorMessage: 'Unexpected GenerateContent shape.' }
  }

  const textChunks: string[] = []
  const thoughtChunks: string[] = []

  // Observed live shape: [ [ chunk, chunk, ... ] ]
  // Each chunk: [ [ [ [ [part, part, ...], "model", ... ] ], ... ] ]
  const chunks = Array.isArray(parsed[0]) ? parsed[0] : parsed
  for (const chunk of chunks) {
    if (!Array.isArray(chunk)) continue
    const candidates = chunk[0]
    if (!Array.isArray(candidates)) continue
    for (const candidate of candidates) {
      if (!Array.isArray(candidate)) continue
      const content = candidate[0]
      if (!Array.isArray(content)) continue
      const parts = content[0]
      const role = content[1]
      if (!Array.isArray(parts)) continue
      if (typeof role === 'string' && role !== 'model') continue

      for (const part of parts) {
        if (!isPartTuple(part)) continue
        const piece = part[1] as string
        if (!piece) continue // Skip empty signature-only parts (e.g. part[1] === '' with part[14] token)
        const isThought = part[12] === 1
        if (isThought) {
          thoughtChunks.push(piece)
        } else {
          textChunks.push(piece)
        }
      }
    }
  }

  return {
    ok: true,
    text: textChunks.join('').trim(),
    thoughts: thoughtChunks.join('').trim()
  }
}

/** Builds a stable turn digest incorporating requestId so identical consecutive replies still register as new. */
export function computeTurnDigest(requestId: string, text: string): string {
  return createHash('sha256').update(`${requestId}:${text}`).digest('hex').slice(0, 12)
}

/** Pure-TS state tracker for AI Studio `GenerateContent` & `UpdatePrompt` CDP network events. */
export class AiStudioNetworkTracker {
  private readonly generateReqIds = new Set<string>()
  private readonly updateReqIds = new Set<string>()
  private readonly statusByReqId = new Map<string, number>()

  private latestRequestId: string | null = null
  private latestText = ''
  private latestThoughts = ''
  private latestError: string | null = null
  private latestDigest: string | null = null
  private lastFinishedAt: string | null = null
  private lastSavedAt: string | null = null

  onRequestWillBeSent(req: { requestId: string; url: string; method: string }): 'generate' | 'update' | null {
    if (isGenerateContentPostRequest(req.url, req.method)) {
      this.generateReqIds.add(req.requestId)
      return 'generate'
    }
    if (isUpdatePromptPostRequest(req.url, req.method)) {
      this.updateReqIds.add(req.requestId)
      return 'update'
    }
    return null
  }

  onResponseReceived(res: { requestId: string; status: number }): void {
    if (this.generateReqIds.has(res.requestId) || this.updateReqIds.has(res.requestId)) {
      this.statusByReqId.set(res.requestId, res.status)
    }
  }

  isTrackedGenerateRequest(requestId: string): boolean {
    return this.generateReqIds.has(requestId)
  }

  isTrackedUpdateRequest(requestId: string): boolean {
    return this.updateReqIds.has(requestId)
  }

  onLoadingFinished(requestId: string, rawBody?: string): AiStudioNetworkSnapshot | null {
    if (this.updateReqIds.has(requestId)) {
      this.updateReqIds.delete(requestId)
      this.statusByReqId.delete(requestId)
      this.lastSavedAt = new Date().toISOString()
      return this.getSnapshot()
    }

    if (!this.generateReqIds.has(requestId)) {
      return null
    }

    this.generateReqIds.delete(requestId)
    const status = this.statusByReqId.get(requestId)
    this.statusByReqId.delete(requestId)

    const finishedAt = new Date().toISOString()
    this.latestRequestId = requestId
    this.lastFinishedAt = finishedAt

    if (rawBody && rawBody.trim().length > 0) {
      const parsed = parseGenerateContentResponseBody(rawBody)
      if (parsed.ok) {
        this.latestText = parsed.text
        this.latestThoughts = parsed.thoughts
        this.latestError = status && status >= 400 ? `HTTP ${status}` : null
      } else {
        this.latestText = ''
        this.latestThoughts = ''
        this.latestError =
          parsed.errorMessage || (status && status >= 400 ? `HTTP ${status}` : 'GenerateContent failed.')
      }
    } else if (status && status >= 400) {
      this.latestText = ''
      this.latestThoughts = ''
      this.latestError = `GenerateContent returned HTTP ${status}.`
    } else {
      this.latestError = null
    }

    const digestInput = this.latestText || this.latestError || ''
    this.latestDigest = computeTurnDigest(requestId, digestInput)
    return this.getSnapshot()
  }

  onLoadingFailed(requestId: string, errorText?: string): AiStudioNetworkSnapshot | null {
    if (this.updateReqIds.has(requestId)) {
      this.updateReqIds.delete(requestId)
      this.statusByReqId.delete(requestId)
      return this.getSnapshot()
    }
    if (!this.generateReqIds.has(requestId)) {
      return null
    }
    this.generateReqIds.delete(requestId)
    this.statusByReqId.delete(requestId)
    this.latestRequestId = requestId
    this.latestText = ''
    this.latestThoughts = ''
    this.latestError = errorText?.trim() || 'GenerateContent network request failed.'
    this.lastFinishedAt = new Date().toISOString()
    this.latestDigest = computeTurnDigest(requestId, this.latestError)
    return this.getSnapshot()
  }

  getSnapshot(): AiStudioNetworkSnapshot {
    return {
      isGenerating: this.generateReqIds.size > 0,
      activeCount: this.generateReqIds.size,
      latestRequestId: this.latestRequestId,
      latestText: this.latestText,
      latestThoughts: this.latestThoughts,
      latestError: this.latestError,
      latestDigest: this.latestDigest,
      lastFinishedAt: this.lastFinishedAt,
      lastSavedAt: this.lastSavedAt
    }
  }

  reset(): void {
    this.generateReqIds.clear()
    this.updateReqIds.clear()
    this.statusByReqId.clear()
    this.latestRequestId = null
    this.latestText = ''
    this.latestThoughts = ''
    this.latestError = null
    this.latestDigest = null
    this.lastFinishedAt = null
    this.lastSavedAt = null
  }
}
