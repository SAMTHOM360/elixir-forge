import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
import {
  ElixirBrain,
  formatClaudePayload,
  formatOpenAIPayload,
  formatVendorPayload,
  type CompiledTurn
} from '../src/index.js'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Cross-vendor adapters & strict thoughtSignature isolation', () => {
  it('preserves thoughtSignature only within compatible { vendor, modelFamily } and strips across switches', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'eb-vendor-'))
    tempDirs.push(root)

    const brain = new ElixirBrain({ workspaceRoot: root })
    await brain.open()

    await brain.recordEvent({
      kind: 'user',
      sourceEngine: { vendor: 'google', model: 'gemini-3.0-pro' },
      payload: { text: 'Inspect security boundary' }
    })
    await brain.recordEvent({
      kind: 'assistant',
      sourceEngine: { vendor: 'google', model: 'gemini-3.0-pro' },
      providerMeta: {
        vendor: 'google',
        modelFamily: 'gemini-3.0',
        opaque: { thoughtSignature: 'gem3-sig-xyz', thought: 'Verify symlink realpath' }
      },
      payload: { text: 'Checking symlink boundary now.' }
    })
    await brain.recordEvent({
      kind: 'tool_call',
      sourceEngine: { vendor: 'google', model: 'gemini-3.0-pro' },
      providerMeta: {
        vendor: 'google',
        modelFamily: 'gemini-3.0',
        opaque: { thoughtSignature: 'gem3-tool-sig' }
      },
      payload: { id: 'call_1', name: 'read_file', args: { path: 'src/security/folder-jail.ts' } }
    })
    await brain.recordEvent({
      kind: 'tool_result',
      sourceEngine: { vendor: 'google', model: 'gemini-3.0-pro' },
      payload: { id: 'call_1', name: 'read_file', result: { ok: true } }
    })

    // 1. Same vendor + same model family (gemini-3.0-pro -> gemini-3.0-flash): thoughtSignature preserved.
    const gem3Ctx = await brain.compileContext({
      targetEngine: { vendor: 'google', model: 'gemini-3.0-flash' },
      includeRepoMap: false
    })
    const gem3Payload = formatVendorPayload(gem3Ctx)
    assert.equal(gem3Payload.vendor, 'gemini')
    assert.deepEqual(gem3Payload.strippedTurnSeqs, [])
    assert.deepEqual(gem3Payload.preservedTurnSeqs, [2, 3])
    const gem3Json = JSON.stringify(gem3Payload.payload)
    assert.ok(gem3Json.includes('gem3-sig-xyz'))
    assert.ok(gem3Json.includes('gem3-tool-sig'))
    if (gem3Payload.vendor === 'gemini') {
      assert.ok(gem3Payload.payload.systemInstruction?.parts[0]?.text.includes('[Immutable Cache Prefix]'))
    }

    // 2. Different Gemini family (gemini-3.0 -> gemini-2.5): thoughtSignature MUST be stripped.
    const gem25Ctx = await brain.compileContext({
      targetEngine: { vendor: 'google', model: 'gemini-2.5-pro' },
      includeRepoMap: false
    })
    const gem25Payload = formatVendorPayload(gem25Ctx)
    assert.equal(gem25Payload.vendor, 'gemini')
    assert.deepEqual(gem25Payload.strippedTurnSeqs, [2, 3])
    const gem25Json = JSON.stringify(gem25Payload.payload)
    assert.equal(gem25Json.includes('gem3-sig-xyz'), false)
    assert.equal(gem25Json.includes('gem3-tool-sig'), false)
    assert.equal(gem25Json.includes('thoughtSignature'), false)

    // 3. Cross-vendor switch to Anthropic Claude: cache_control applied, thoughtSignature stripped, tool blocks mapped.
    const claudeCtx = await brain.compileContext({
      targetEngine: { vendor: 'anthropic', model: 'claude-sonnet-4.5' },
      includeRepoMap: false
    })
    const claudePayload = formatVendorPayload(claudeCtx)
    assert.equal(claudePayload.vendor, 'claude')
    assert.equal(claudePayload.cacheControlApplied, true)
    assert.deepEqual(claudePayload.strippedTurnSeqs, [2, 3])
    const claudeJson = JSON.stringify(claudePayload.payload)
    assert.equal(claudeJson.includes('gem3-sig-xyz'), false)
    assert.equal(claudeJson.includes('gem3-tool-sig'), false)
    assert.equal(claudeJson.includes('thoughtSignature'), false)
    if (claudePayload.vendor === 'claude') {
      assert.deepEqual(claudePayload.payload.system?.[0]?.cache_control, { type: 'ephemeral' })
      assert.ok(claudeJson.includes('"type":"tool_use"'))
      assert.ok(claudeJson.includes('"type":"tool_result"'))
    }

    // 4. Cross-vendor switch to OpenAI-compatible: thoughtSignature stripped, tool_calls + tool role mapped.
    const openaiCtx = await brain.compileContext({
      targetEngine: { vendor: 'openai', model: 'gpt-4.1' },
      includeRepoMap: false
    })
    const openaiPayload = formatVendorPayload(openaiCtx)
    assert.equal(openaiPayload.vendor, 'openai')
    assert.deepEqual(openaiPayload.strippedTurnSeqs, [2, 3])
    const openaiJson = JSON.stringify(openaiPayload.payload)
    assert.equal(openaiJson.includes('gem3-sig-xyz'), false)
    assert.equal(openaiJson.includes('thoughtSignature'), false)
    assert.ok(openaiJson.includes('"tool_calls"'))
    assert.ok(openaiJson.includes('"role":"tool"'))

    brain.close()
  })

  it('enforces defense-in-depth stripping on raw unstripped CompiledTurn[] and Anthropic thinking signatures', () => {
    const rawTurns: CompiledTurn[] = [
      {
        seq: 1,
        kind: 'assistant',
        sourceEngine: { vendor: 'google', model: 'gemini-3.0-pro' },
        providerMeta: {
          vendor: 'google',
          modelFamily: 'gemini-3.0',
          opaque: { thoughtSignature: 'unstripped-meta-leak' }
        },
        payload: {
          text: 'Hello',
          thoughtSignature: 'stray-payload-leak'
        },
        strippedProviderMeta: false,
        ts: '2027-01-02T00:00:00.000Z'
      },
      {
        seq: 2,
        kind: 'assistant',
        sourceEngine: { vendor: 'anthropic', model: 'claude-sonnet-4.5' },
        providerMeta: {
          vendor: 'anthropic',
          modelFamily: 'claude-4.5',
          opaque: { thinking: 'internal thoughts', signature: 'claude-think-sig-99' }
        },
        payload: { text: 'Claude answer' },
        strippedProviderMeta: false,
        ts: '2027-01-02T00:00:01.000Z'
      }
    ]

    // Targeting Claude 4.5 strips Google leak (turn 1) while preserving Claude 4.5 thinking signature (turn 2).
    const claudeSame = formatClaudePayload(rawTurns, {
      vendor: 'anthropic',
      model: 'claude-opus-4.5'
    })
    assert.deepEqual(claudeSame.strippedTurnSeqs, [1])
    assert.deepEqual(claudeSame.preservedTurnSeqs, [2])
    const sameJson = JSON.stringify(claudeSame.payload)
    assert.equal(sameJson.includes('unstripped-meta-leak'), false)
    assert.equal(sameJson.includes('stray-payload-leak'), false)
    assert.ok(sameJson.includes('claude-think-sig-99'))

    // Targeting Claude 3.7 strips BOTH Google and Claude 4.5 signatures.
    const claudeOlder = formatClaudePayload(rawTurns, {
      vendor: 'anthropic',
      model: 'claude-3-7-sonnet'
    })
    assert.deepEqual(claudeOlder.strippedTurnSeqs, [1, 2])
    assert.equal(JSON.stringify(claudeOlder.payload).includes('claude-think-sig-99'), false)

    // Targeting OpenRouter/OpenAI strips ALL opaque reasoning tokens.
    const openrouter = formatOpenAIPayload(rawTurns, {
      vendor: 'openrouter',
      model: 'anthropic/claude-sonnet-4.5'
    })
    assert.deepEqual(openrouter.strippedTurnSeqs, [1, 2])
    const openrouterJson = JSON.stringify(openrouter.payload)
    assert.equal(openrouterJson.includes('unstripped-meta-leak'), false)
    assert.equal(openrouterJson.includes('stray-payload-leak'), false)
    assert.equal(openrouterJson.includes('claude-think-sig-99'), false)
  })
})
