import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  ApiRouter,
  buildChatCompletionsUrl,
  buildModelsUrl,
  parseHealedSelectorJson,
  PROVIDER_PRESETS,
  redactApiKey,
  type ProviderConfig
} from '../src/core/api-router'

function makeResponse(status: number, body: unknown): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

describe('api-router helpers', () => {
  it('normalizes OpenAI-compatible URLs and includes OmniRoute preset', () => {
    const omni = PROVIDER_PRESETS.find((p) => p.id === 'omniroute')
    assert.ok(omni)
    assert.equal(omni.baseUrl, 'http://127.0.0.1:20128/v1')
    assert.equal(buildModelsUrl('http://127.0.0.1:20128/v1/'), 'http://127.0.0.1:20128/v1/models')
    assert.equal(omni.requiresKey, false)
    assert.equal(
      buildChatCompletionsUrl('http://localhost:20128/v1///'),
      'http://localhost:20128/v1/chat/completions'
    )
    assert.equal(
      buildChatCompletionsUrl('https://openrouter.ai/api/v1/chat/completions'),
      'https://openrouter.ai/api/v1/chat/completions'
    )
    assert.throws(() => buildChatCompletionsUrl('file:///etc/passwd'))
  })

  it('redacts API keys safely', () => {
    assert.equal(redactApiKey(''), '')
    assert.equal(redactApiKey('short'), '••••')
    assert.equal(redactApiKey('sk-1234567890abcd'), 'sk-•••abcd')
  })
})

describe('ApiRouter fallback chain', () => {
  it('falls back from Provider #1 (429) to Provider #2 (OmniRoute) without losing messages', async () => {
    const seenPayloads: Array<{ url: string; auth?: string; model?: string; msgCount: number }> = []

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input)
      const headers = (init?.headers ?? {}) as Record<string, string>
      const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string; messages?: unknown[] }
      seenPayloads.push({
        url,
        auth: headers['Authorization'],
        model: body.model,
        msgCount: Array.isArray(body.messages) ? body.messages.length : 0
      })

      if (url.includes('provider-one')) {
        return makeResponse(429, { error: { message: 'Rate limit exceeded' } })
      }
      return makeResponse(200, {
        choices: [{ message: { content: 'Fallback succeeded' } }],
        usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 }
      })
    }

    const router = new ApiRouter(mockFetch)
    const providers: ProviderConfig[] = [
      {
        id: 'p1',
        name: 'Primary Free',
        preset: 'groq',
        baseUrl: 'https://provider-one.test/v1',
        model: 'llama-free',
        apiKey: 'gsk_secret_123456',
        enabled: true,
        priority: 1,
        requiresKey: true
      },
      {
        id: 'p2',
        name: 'OmniRoute Local',
        preset: 'omniroute',
        baseUrl: 'http://localhost:20128/v1',
        model: 'auto',
        apiKey: '',
        enabled: true,
        priority: 2,
        requiresKey: false
      }
    ]

    const res = await router.complete(
      {
        messages: [
          { role: 'system', content: 'Be brief.' },
          { role: 'user', content: 'Explain fallback' }
        ]
      },
      providers
    )

    assert.equal(res.ok, true)
    assert.equal(res.providerId, 'p2')
    assert.equal(res.content, 'Fallback succeeded')
    assert.equal(res.attempts.length, 2)
    assert.equal(res.attempts[0]?.status, 429)
    assert.equal(res.attempts[0]?.retryable, true)
    assert.equal(res.attempts[1]?.ok, true)
    assert.equal(seenPayloads[0]?.auth, 'Bearer gsk_secret_123456')
    assert.equal(seenPayloads[1]?.auth, undefined)
    assert.equal(seenPayloads[1]?.msgCount, 2)

    const stats = router.getUsageSnapshot()
    assert.equal(stats.find((s) => s.providerId === 'p1')?.rateLimits, 1)
    assert.equal(stats.find((s) => s.providerId === 'p2')?.successes, 1)
    assert.equal(stats.find((s) => s.providerId === 'p2')?.totalTokens, 50)
  })

  it('stops immediately on non-retryable 401 auth error', async () => {
    let calls = 0
    const mockFetch: typeof fetch = async () => {
      calls += 1
      return makeResponse(401, { error: { message: 'Invalid API key' } })
    }
    const router = new ApiRouter(mockFetch)
    const providers: ProviderConfig[] = [
      {
        id: 'p1',
        name: 'Bad Key',
        preset: 'gemini',
        baseUrl: 'https://bad.test/v1',
        model: 'gemini-2.5-flash',
        apiKey: 'wrong_key_12345',
        enabled: true,
        priority: 1,
        requiresKey: true
      },
      {
        id: 'p2',
        name: 'Second',
        preset: 'omniroute',
        baseUrl: 'http://localhost:20128/v1',
        model: 'auto',
        apiKey: '',
        enabled: true,
        priority: 2,
        requiresKey: false
      }
    ]

    const res = await router.complete({ messages: [{ role: 'user', content: 'Hi' }] }, providers)
    assert.equal(res.ok, false)
    assert.equal(calls, 1)
    assert.equal(res.attempts[0]?.retryable, false)
    assert.match(res.error ?? '', /Invalid API key/)
  })

  it('falls back on network error and compresses handoff brief', async () => {
    let idx = 0
    const mockFetch: typeof fetch = async () => {
      idx += 1
      if (idx === 1) throw new Error('connect ECONNREFUSED')
      return makeResponse(200, {
        choices: [{ message: { content: '## Goal\nShip Draft 1\n## Next\nRun tests' } }]
      })
    }
    const router = new ApiRouter(mockFetch)
    const providers: ProviderConfig[] = [
      {
        id: 'down',
        name: 'Down Omni',
        preset: 'omniroute',
        baseUrl: 'http://localhost:20128/v1',
        model: 'auto',
        apiKey: '',
        enabled: true,
        priority: 1,
        requiresKey: false
      },
      {
        id: 'up',
        name: 'Backup Free',
        preset: 'openrouter',
        baseUrl: 'https://openrouter.test/api/v1',
        model: 'gemma:free',
        apiKey: 'or-key-12345678',
        enabled: true,
        priority: 2,
        requiresKey: true
      }
    ]

    const res = await router.compressHandoffBrief('Long brief text...', providers, 400)
    assert.equal(res.ok, true)
    assert.equal(res.providerId, 'up')
    assert.match(res.content, /Ship Draft 1/)
  })

  it('unwraps fetch err.cause details and fetches model lists', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input)
      if (url.endsWith('/models')) {
        return makeResponse(200, { data: [{ id: 'openrouter/free' }, { id: 'qwen:free' }] })
      }
      const err = new TypeError('fetch failed') as TypeError & { cause?: unknown }
      err.cause = { code: 'ECONNREFUSED', message: 'connect ECONNREFUSED 127.0.0.1:20128' }
      throw err
    }
    const router = new ApiRouter(mockFetch)
    const provider: ProviderConfig = {
      id: 'omni',
      name: 'OmniRoute',
      preset: 'omniroute',
      baseUrl: 'http://127.0.0.1:20128/v1',
      model: 'auto',
      apiKey: '',
      enabled: true,
      priority: 1,
      requiresKey: false
    }

    const modelsRes = await router.listModels(provider)
    assert.equal(modelsRes.ok, true)
    assert.deepEqual(modelsRes.models, ['openrouter/free', 'qwen:free'])

    const testRes = await router.testProvider(provider)
    assert.equal(testRes.ok, false)
    assert.match(testRes.error ?? '', /ECONNREFUSED/)
  })

  it('parses and suggests healed adapter CSS selectors safely', async () => {
    assert.deepEqual(
      parseHealedSelectorJson('```json\n{"selector":"#prompt-box","reason":"new id"}\n```'),
      { selector: '#prompt-box', reason: 'new id' }
    )
    assert.equal(parseHealedSelectorJson('{"selector":"<script>alert(1)</script>"}'), null)
    assert.equal(parseHealedSelectorJson('{"selector":"a;b"}'), null)
    assert.equal(parseHealedSelectorJson('not json'), null)

    const mockFetch: typeof fetch = async () =>
      makeResponse(200, {
        choices: [
          {
            message: {
              content: JSON.stringify({
                selector: "textarea[data-testid='composer']",
                reason: 'Matched composer textarea'
              })
            }
          }
        ]
      })
    const router = new ApiRouter(mockFetch)
    const res = await router.suggestHealedSelector(
      {
        adapterName: 'Test Site',
        url: 'https://example.com/chat',
        role: 'input',
        failedSelector: '#old-input',
        domSnippet: '<textarea data-testid="composer"></textarea>'
      },
      [
        {
          id: 'p1',
          name: 'Local',
          preset: 'omniroute',
          baseUrl: 'http://127.0.0.1:20128/v1',
          model: 'auto',
          apiKey: '',
          enabled: true,
          priority: 1,
          requiresKey: false
        }
      ]
    )
    assert.equal(res.ok, true)
    assert.equal(res.selector, "textarea[data-testid='composer']")
    assert.equal(res.reason, 'Matched composer textarea')
  })
})
