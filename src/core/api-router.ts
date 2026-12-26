export type ProviderPresetId = 'omniroute' | 'gemini' | 'openrouter' | 'groq' | 'glm' | 'custom'

export interface ProviderPreset {
  id: ProviderPresetId
  label: string
  baseUrl: string
  defaultModel: string
  requiresKey: boolean
  notes: string
}

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'omniroute',
    label: 'OmniRoute (Local)',
    baseUrl: 'http://127.0.0.1:20128/v1',
    defaultModel: 'auto',
    requiresKey: false,
    notes: 'Local free-tier gateway on port 20128 (OpenAI-compatible).'
  },
  {
    id: 'gemini',
    label: 'Gemini API (Free Tier)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    requiresKey: true,
    notes: 'Google AI Studio OpenAI-compatible endpoint.'
  },
  {
    id: 'openrouter',
    label: 'OpenRouter (Free Models)',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openrouter/free',
    requiresKey: true,
    notes: 'Use openrouter/free or any :free model slug on openrouter.ai.'
  },
  {
    id: 'groq',
    label: 'Groq (Free Tier)',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    requiresKey: true,
    notes: 'Fast free-tier OpenAI-compatible inference.'
  },
  {
    id: 'glm',
    label: 'GLM (Z.ai Free)',
    baseUrl: 'https://api.z.ai/api/paas/v4',
    defaultModel: 'glm-4.5-flash',
    requiresKey: true,
    notes: 'Z.ai OpenAI-compatible endpoint.'
  },
  {
    id: 'custom',
    label: 'Custom OpenAI-Compatible',
    baseUrl: '',
    defaultModel: '',
    requiresKey: false,
    notes: 'Any local (Ollama/LM Studio) or remote /v1 endpoint.'
  }
] as const

export interface ProviderConfig {
  id: string
  name: string
  preset: ProviderPresetId
  baseUrl: string
  model: string
  apiKey: string
  enabled: boolean
  priority: number
  timeoutMs?: number
  requiresKey?: boolean
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface CompletionRequest {
  messages: ChatMessage[]
  temperature?: number
  maxTokens?: number
  preferredProviderId?: string
  signal?: AbortSignal
}

export interface CompletionAttempt {
  providerId: string
  providerName: string
  model: string
  ok: boolean
  status?: number
  retryable?: boolean
  error?: string
  latencyMs: number
}

export interface CompletionUsage {
  promptTokens?: number
  completionTokens?: number
  totalTokens?: number
}

export interface CompletionResult {
  ok: boolean
  providerId?: string
  providerName?: string
  model?: string
  content: string
  attempts: CompletionAttempt[]
  usage?: CompletionUsage
  error?: string
}

export interface ProviderUsageStats {
  providerId: string
  requests: number
  successes: number
  failures: number
  rateLimits: number
  totalTokens: number
  lastError?: string
  lastUsedAt?: string
}

export type FetchLike = typeof fetch

const DEFAULT_TIMEOUT_MS = 25000
const RETRYABLE_STATUSES = new Set([402, 408, 429, 500, 502, 503, 504])

export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!trimmed) throw new Error('Provider base URL cannot be empty.')
  const parsed = new URL(trimmed)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Provider base URL must use http:// or https://.')
  }
  return trimmed
}

export function buildChatCompletionsUrl(baseUrl: string): string {
  const clean = normalizeBaseUrl(baseUrl)
  if (clean.endsWith('/chat/completions')) return clean
  return `${clean}/chat/completions`
}

export function buildModelsUrl(baseUrl: string): string {
  const clean = normalizeBaseUrl(baseUrl)
  if (clean.endsWith('/chat/completions')) {
    return clean.slice(0, -'/chat/completions'.length) + '/models'
  }
  if (clean.endsWith('/models')) return clean
  return `${clean}/models`
}

function describeNetworkError(err: unknown, url: string, timeoutMs: number): string {
  if (err instanceof Error && err.name === 'AbortError') {
    return `Timed out after ${timeoutMs}ms`
  }
  const e = err as Error & {
    code?: string
    cause?: { code?: string; message?: string; errors?: Array<{ code?: string; message?: string }> }
  }
  const causeMsg =
    e?.cause?.errors?.map((sub) => sub.message || sub.code).filter(Boolean).join('; ') ||
    e?.cause?.message ||
    e?.cause?.code ||
    e?.code
  const base = causeMsg || e?.message || 'Network error'
  if (/ECONNREFUSED/i.test(base)) {
    return `${base} (is the server running at ${new URL(url).origin}?)`
  }
  return base
}

export function redactApiKey(apiKey: string): string {
  const trimmed = apiKey.trim()
  if (!trimmed) return ''
  if (trimmed.length <= 8) return '••••'
  return `${trimmed.slice(0, 3)}•••${trimmed.slice(-4)}`
}

export function isProviderReady(provider: ProviderConfig): boolean {
  if (!provider.enabled) return false
  if (!provider.baseUrl.trim() || !provider.model.trim()) return false
  const needsKey = provider.requiresKey ?? provider.preset !== 'omniroute'
  if (needsKey && !provider.apiKey.trim()) return false
  return true
}

function isQuotaLikeError(text: string): boolean {
  return /(rate[\s_-]?limit|quota|resource[\s_-]?exhausted|too many requests|credit|capacity)/i.test(
    text
  )
}

function extractErrorMessage(bodyText: string, status: number): string {
  const trimmed = bodyText.trim()
  if (!trimmed) return `HTTP ${status}`
  try {
    const json = JSON.parse(trimmed) as { error?: { message?: string } | string; message?: string }
    if (typeof json.error === 'string' && json.error) return json.error
    if (json.error && typeof json.error === 'object' && json.error.message) {
      return json.error.message
    }
    if (json.message) return json.message
  } catch {
    // Plain-text error body.
  }
  return trimmed.slice(0, 240)
}

function extractContentFromResponse(raw: unknown): string {
  const obj = raw as {
    choices?: Array<{
      message?: { content?: string | Array<{ type?: string; text?: string }> }
      text?: string
    }>
  }
  const choice = obj?.choices?.[0]
  const content = choice?.message?.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('')
      .trim()
  }
  if (typeof choice?.text === 'string') return choice.text
  return ''
}

function extractUsageFromResponse(raw: unknown): CompletionUsage | undefined {
  const u = (raw as { usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } })
    ?.usage
  if (!u || typeof u !== 'object') return undefined
  return {
    promptTokens: typeof u.prompt_tokens === 'number' ? u.prompt_tokens : undefined,
    completionTokens: typeof u.completion_tokens === 'number' ? u.completion_tokens : undefined,
    totalTokens: typeof u.total_tokens === 'number' ? u.total_tokens : undefined
  }
}

export function estimateApproxTokens(text: string): number {
  if (!text) return 0
  return Math.ceil(text.length / 4)
}

/**
 * Pure-TS OpenAI-compatible router with ordered fallback chain on 429 / quota / timeout / 5xx.
 * Uses Node 22 native fetch (injectable for unit tests) and zero native dependencies.
 */
export class ApiRouter {
  private readonly fetchFn: FetchLike
  private readonly usage = new Map<string, ProviderUsageStats>()

  constructor(fetchFn: FetchLike = globalThis.fetch) {
    this.fetchFn = fetchFn
  }

  private recordStats(
    providerId: string,
    ok: boolean,
    rateLimited: boolean,
    totalTokens: number,
    error?: string
  ): void {
    const prev = this.usage.get(providerId) ?? {
      providerId,
      requests: 0,
      successes: 0,
      failures: 0,
      rateLimits: 0,
      totalTokens: 0
    }
    const next: ProviderUsageStats = {
      ...prev,
      requests: prev.requests + 1,
      successes: prev.successes + (ok ? 1 : 0),
      failures: prev.failures + (ok ? 0 : 1),
      rateLimits: prev.rateLimits + (rateLimited ? 1 : 0),
      totalTokens: prev.totalTokens + totalTokens,
      lastError: ok ? undefined : error,
      lastUsedAt: new Date().toISOString()
    }
    this.usage.set(providerId, next)
  }

  getUsageSnapshot(): ProviderUsageStats[] {
    return Array.from(this.usage.values())
  }

  async complete(req: CompletionRequest, providers: ProviderConfig[]): Promise<CompletionResult> {
    return this.runCompletion(req, providers)
  }

  async completeStream(
    req: CompletionRequest,
    providers: ProviderConfig[],
    onDelta?: (delta: string) => void
  ): Promise<CompletionResult> {
    return this.runCompletion(req, providers, onDelta)
  }

  private async runCompletion(
    req: CompletionRequest,
    providers: ProviderConfig[],
    onDelta?: (delta: string) => void
  ): Promise<CompletionResult> {
    if (!Array.isArray(req.messages) || req.messages.length === 0) {
      return { ok: false, content: '', attempts: [], error: 'Completion request has no messages.' }
    }

    const ordered = providers
      .filter(isProviderReady)
      .sort((a, b) => {
        if (req.preferredProviderId) {
          if (a.id === req.preferredProviderId) return -1
          if (b.id === req.preferredProviderId) return 1
        }
        return a.priority - b.priority
      })

    if (ordered.length === 0) {
      return {
        ok: false,
        content: '',
        attempts: [],
        error: 'No enabled, configured API provider is available. Open API Router settings to add one.'
      }
    }

    const attempts: CompletionAttempt[] = []

    for (const provider of ordered) {
      const startedAt = Date.now()
      let url: string
      try {
        url = buildChatCompletionsUrl(provider.baseUrl)
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Invalid provider URL'
        attempts.push({
          providerId: provider.id,
          providerName: provider.name,
          model: provider.model,
          ok: false,
          retryable: true,
          error: msg,
          latencyMs: Date.now() - startedAt
        })
        this.recordStats(provider.id, false, false, 0, msg)
        continue
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json'
      }
      if (provider.apiKey.trim()) {
        headers['Authorization'] = `Bearer ${provider.apiKey.trim()}`
      }
      if (provider.preset === 'openrouter') {
        headers['X-Title'] = 'ElixirForge'
      }

      const streaming = Boolean(onDelta)
      const payload: Record<string, unknown> = {
        model: provider.model,
        messages: req.messages
      }
      if (streaming) payload.stream = true
      if (typeof req.temperature === 'number') payload.temperature = req.temperature
      if (typeof req.maxTokens === 'number') payload.max_tokens = req.maxTokens

      const timeoutMs = Math.max(2000, Math.min(provider.timeoutMs ?? DEFAULT_TIMEOUT_MS, 120000))
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      const onExternalAbort = () => controller.abort()
      if (req.signal?.aborted) { 
        clearTimeout(timer)
        return { ok: false, content: '', attempts, error: 'Aborted by user.' }
      }
      req.signal?.addEventListener('abort', onExternalAbort, { once: true })

      try {
        const res = await this.fetchFn(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: controller.signal
        })

        const latencyMs = Date.now() - startedAt

        if (!res.ok) {
          const bodyText = await res.text()
          const errMsg = extractErrorMessage(bodyText, res.status)
          const rateLimited = res.status === 429 || isQuotaLikeError(errMsg)
          const retryable = RETRYABLE_STATUSES.has(res.status) || rateLimited
          attempts.push({
            providerId: provider.id,
            providerName: provider.name,
            model: provider.model,
            ok: false,
            status: res.status,
            retryable,
            error: errMsg,
            latencyMs
          })
          this.recordStats(provider.id, false, rateLimited, 0, errMsg)
          if (retryable) continue
          return {
            ok: false,
            content: '',
            attempts,
            error: `${provider.name}: ${errMsg}`
          }
        }

        const contentType = (res.headers.get('content-type') || '').toLowerCase()
        if (streaming && contentType.includes('text/event-stream') && res.body) {
          const reader = res.body.getReader()
          const decoder = new TextDecoder()
          let buffer = ''
          let fullContent = ''
          let streamUsage: CompletionUsage | undefined

          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            const lines = buffer.split(/\r?\n/)
            buffer = lines.pop() ?? ''
            for (const rawLine of lines) {
              const line = rawLine.trim()
              if (!line.startsWith('data:')) continue
              const data = line.slice(5).trim()
              if (!data || data === '[DONE]') continue
              try {
                const chunkJson = JSON.parse(data) as {
                  choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>
                  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
                }
                const piece = chunkJson?.choices?.[0]?.delta?.content ?? chunkJson?.choices?.[0]?.message?.content ?? ''
                if (piece) {
                  fullContent += piece
                  onDelta?.(piece)
                }
                const u = extractUsageFromResponse(chunkJson)
                if (u) streamUsage = u
              } catch {
                // Ignore malformed partial SSE keepalive lines.
              }
            }
          }

          const usedTokens = streamUsage?.totalTokens ?? estimateApproxTokens(fullContent)
          attempts.push({
            providerId: provider.id,
            providerName: provider.name,
            model: provider.model,
            ok: true,
            status: res.status,
            latencyMs: Date.now() - startedAt
          })
          this.recordStats(provider.id, true, false, usedTokens)
          return {
            ok: true,
            providerId: provider.id,
            providerName: provider.name,
            model: provider.model,
            content: fullContent,
            attempts,
            usage: streamUsage
          }
        }

        const bodyText = await res.text()
        let parsed: unknown
        try {
          parsed = JSON.parse(bodyText)
        } catch {
          const errMsg = 'Provider returned invalid JSON.'
          attempts.push({
            providerId: provider.id,
            providerName: provider.name,
            model: provider.model,
            ok: false,
            status: res.status,
            retryable: true,
            error: errMsg,
            latencyMs
          })
          this.recordStats(provider.id, false, false, 0, errMsg)
          continue
        }

        const content = extractContentFromResponse(parsed)
        if (streaming && content) onDelta?.(content)
        const usage = extractUsageFromResponse(parsed)
        const usedTokens = usage?.totalTokens ?? estimateApproxTokens(content)
        attempts.push({
          providerId: provider.id,
          providerName: provider.name,
          model: provider.model,
          ok: true,
          status: res.status,
          latencyMs
        })
        this.recordStats(provider.id, true, false, usedTokens)
        return {
          ok: true,
          providerId: provider.id,
          providerName: provider.name,
          model: provider.model,
          content,
          attempts,
          usage
        }
      } catch (err: unknown) {
        const latencyMs = Date.now() - startedAt
        if (req.signal?.aborted) {
          return { ok: false, content: '', attempts, error: 'Aborted by user.' }
        }
        const errMsg = describeNetworkError(err, url, timeoutMs)
        attempts.push({
          providerId: provider.id,
          providerName: provider.name,
          model: provider.model,
          ok: false,
          retryable: true,
          error: errMsg,
          latencyMs
        })
        this.recordStats(provider.id, false, false, 0, errMsg)
      } finally {
        clearTimeout(timer)
        req.signal?.removeEventListener('abort', onExternalAbort)
      }
    }

    const lastErr = attempts[attempts.length - 1]?.error || 'All providers failed.'
    return {
      ok: false,
      content: '',
      attempts,
      error: `All ${attempts.length} provider(s) failed. Last error: ${lastErr}`
    }
  }

  async listModels(provider: ProviderConfig): Promise<{ ok: boolean; models: string[]; error?: string }> {
    let url: string
    try {
      url = buildModelsUrl(provider.baseUrl)
    } catch (err: unknown) {
      return { ok: false, models: [], error: err instanceof Error ? err.message : 'Invalid URL' }
    }
    const headers: Record<string, string> = {}
    if (provider.apiKey.trim()) {
      headers['Authorization'] = `Bearer ${provider.apiKey.trim()}`
    }
    const timeoutMs = Math.max(2000, Math.min(provider.timeoutMs ?? 12000, 30000))
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await this.fetchFn(url, { method: 'GET', headers, signal: controller.signal })
      const bodyText = await res.text()
      if (!res.ok) {
        return { ok: false, models: [], error: extractErrorMessage(bodyText, res.status) }
      }
      const parsed = JSON.parse(bodyText) as { data?: Array<{ id?: string }> }
      const models = Array.isArray(parsed?.data)
        ? parsed.data.map((m) => String(m?.id ?? '').trim()).filter(Boolean)
        : []
      return { ok: true, models }
    } catch (err: unknown) {
      return { ok: false, models: [], error: describeNetworkError(err, url, timeoutMs) }
    } finally {
      clearTimeout(timer)
    }
  }

  async testProvider(provider: ProviderConfig): Promise<CompletionResult> {
    return this.complete(
      {
        messages: [{ role: 'user', content: 'Reply with only: OK' }],
        temperature: 0,
        maxTokens: 64,
        preferredProviderId: provider.id
      },
      [{ ...provider, enabled: true, priority: 0 }]
    )
  }

  async compressHandoffBrief(
    rawBrief: string,
    providers: ProviderConfig[],
    targetTokens = 450
  ): Promise<CompletionResult> {
    return this.complete(
      {
        messages: [
          {
            role: 'system',
            content:
              'Compress this IDE handoff brief to stay concise and under ' +
              targetTokens +
              ' tokens. Preserve verbatim: active goal, exact file paths, key decisions, active errors, and exact next pending step. Output clean Markdown only with no preamble.'
          },
          { role: 'user', content: rawBrief }
        ],
        temperature: 0.1,
        maxTokens: Math.max(256, Math.min(targetTokens + 180, 1024))
      },
      providers
    )
  }

  async compressErrorLog(
    rawLog: string,
    providers: ProviderConfig[],
    maxOutputTokens = 300
  ): Promise<CompletionResult> {
    const clipped = rawLog.length > 16000 ? rawLog.slice(-16000) : rawLog
    return this.complete(
      {
        messages: [
          {
            role: 'system',
            content:
              'Extract only the actionable error messages, failing file/line locations, and root cause from this command/build log. Keep output compact and faithful.'
          },
          { role: 'user', content: clipped }
        ],
        temperature: 0,
        maxTokens: maxOutputTokens
      },
      providers
    )
  }

  async suggestHealedSelector(
    req: SelectorHealRequest,
    providers: ProviderConfig[]
  ): Promise<SelectorHealResult> {
    const clippedDom = req.domSnippet.length > 8000 ? req.domSnippet.slice(0, 8000) : req.domSnippet
    const res = await this.complete(
      {
        messages: [
          {
            role: 'system',
            content:
              'You repair broken CSS selectors for web AI chat interfaces. Given a DOM snippet, return ONLY a compact JSON object {"selector":"<valid CSS selector>","reason":"<brief reason>"} with no markdown prose.'
          },
          {
            role: 'user',
            content: JSON.stringify({
              adapterName: req.adapterName,
              url: req.url,
              role: req.role,
              failedSelector: req.failedSelector,
              domSnippet: clippedDom
            })
          }
        ],
        temperature: 0.1,
        maxTokens: 256
      },
      providers
    )
    if (!res.ok) {
      return { ok: false, error: res.error ?? 'Selector healing completion failed.' }
    }
    const parsed = parseHealedSelectorJson(res.content)
    if (!parsed) {
      return { ok: false, error: 'Model did not return a valid CSS selector JSON object.' }
    }
    return {
      ok: true,
      selector: parsed.selector,
      reason: parsed.reason,
      providerName: res.providerName,
      model: res.model
    }
  }
}

export type AdapterSelectorRole = 'input' | 'sendButton' | 'responseContainer' | 'stopButton'

export interface SelectorHealRequest {
  adapterName: string
  url: string
  role: AdapterSelectorRole
  failedSelector: string
  domSnippet: string
}

export interface SelectorHealResult {
  ok: boolean
  selector?: string
  reason?: string
  providerName?: string
  model?: string
  error?: string
}

export function parseHealedSelectorJson(raw: string): { selector: string; reason?: string } | null {
  const stripped = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  try {
    const obj = JSON.parse(stripped) as Record<string, unknown>
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
    if (typeof obj.selector !== 'string') return null
    const selector = obj.selector.trim()
    if (!selector || selector.length > 300 || /[\r\n;]/.test(selector) || /<script/i.test(selector)) {
      return null
    }
    const reason = typeof obj.reason === 'string' && obj.reason.trim() ? obj.reason.trim() : undefined
    return { selector, reason }
  } catch {
    return null
  }
}
