import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  AiStudioNetworkTracker,
  isGenerateContentPostRequest,
  isUpdatePromptPostRequest,
  parseGenerateContentResponseBody
} from '../src/core/aistudio-rpc'

describe('aistudio-rpc parser and network tracker', () => {
  it('matches GenerateContent and UpdatePrompt POST calls while ignoring OPTIONS preflights and other RPCs', () => {
    const genUrl =
      'https://alkalimakersuite-pa.clients6.google.com/$rpc/google.internal.alkali.applications.makersuite.v1.MakerSuiteService/GenerateContent'
    const updUrl =
      'https://alkalimakersuite-pa.clients6.google.com/$rpc/google.internal.alkali.applications.makersuite.v1.MakerSuiteService/UpdatePrompt'
    const countUrl =
      'https://alkalimakersuite-pa.clients6.google.com/$rpc/google.internal.alkali.applications.makersuite.v1.MakerSuiteService/CountTokens'

    assert.equal(isGenerateContentPostRequest(genUrl, 'POST'), true)
    assert.equal(isGenerateContentPostRequest(genUrl, 'post'), true)
    assert.equal(isGenerateContentPostRequest(genUrl, 'OPTIONS'), false)
    assert.equal(isGenerateContentPostRequest(countUrl, 'POST'), false)

    assert.equal(isUpdatePromptPostRequest(updUrl, 'POST'), true)
    assert.equal(isUpdatePromptPostRequest(updUrl, 'OPTIONS'), false)
    assert.equal(isUpdatePromptPostRequest(genUrl, 'POST'), false)
  })

  it('parses multi-chunk GenerateContent responses, separates thoughts, ignores signature-only parts, and strips XSSI prefix', () => {
    const samplePayload = [
      [
        [[[[[[null, '**Thinking**\n\nAnalyzing user greeting.', null, null, null, null, null, null, null, null, null, null, 1]], 'model']]], null, [100]],
        [[[[[[null, 'Hello!']], 'model']]], null, [3185]],
        [[[[[[null, ' How can I help you today?']], 'model']]], null, [3194]],
        [
          [
            [
              [
                [
                  [null, '', null, null, null, null, null, null, null, null, null, null, null, null, 'synthetic-opaque-signature-token']
                ],
                'model'
              ],
              1
            ]
          ]
        ],
        [null, null, null, ['1700000000000000', 123456]]
      ]
    ]

    const res = parseGenerateContentResponseBody(`)]}'\n${JSON.stringify(samplePayload)}`)
    assert.equal(res.ok, true)
    assert.equal(res.text, 'Hello! How can I help you today?')
    assert.equal(res.thoughts, '**Thinking**\n\nAnalyzing user greeting.')
  })

  it('extracts gRPC and JSON error envelopes and handles malformed payloads safely', () => {
    const grpcErr = parseGenerateContentResponseBody('[7,"The caller does not have permission"]')
    assert.equal(grpcErr.ok, false)
    assert.equal(grpcErr.errorMessage, '[7] The caller does not have permission')

    const objErr = parseGenerateContentResponseBody(
      JSON.stringify({ error: { code: 429, message: 'Quota exceeded for model' } })
    )
    assert.equal(objErr.ok, false)
    assert.equal(objErr.errorMessage, '[429] Quota exceeded for model')

    const truncated = parseGenerateContentResponseBody('[[[[null,"partial')
    assert.equal(truncated.ok, false)
    assert.equal(truncated.text, '')
  })

  it('tracks GenerateContent & UpdatePrompt lifecycles and emits unique digests for identical replies', () => {
    const tracker = new AiStudioNetworkTracker()
    const genUrl =
      'https://alkalimakersuite-pa.clients6.google.com/$rpc/google.internal.alkali.applications.makersuite.v1.MakerSuiteService/GenerateContent'
    const updUrl =
      'https://alkalimakersuite-pa.clients6.google.com/$rpc/google.internal.alkali.applications.makersuite.v1.MakerSuiteService/UpdatePrompt'

    // CORS OPTIONS preflight must be ignored
    assert.equal(tracker.onRequestWillBeSent({ requestId: 'opt-1', url: genUrl, method: 'OPTIONS' }), null)
    assert.equal(tracker.getSnapshot().isGenerating, false)

    // Turn 1 GenerateContent POST
    assert.equal(tracker.onRequestWillBeSent({ requestId: 'req-1', url: genUrl, method: 'POST' }), 'generate')
    tracker.onResponseReceived({ requestId: 'req-1', status: 200 })
    assert.equal(tracker.getSnapshot().isGenerating, true)

    const body1 = JSON.stringify([[[[[[[[null, 'Hello! How can I help?']], 'model']]]]]])
    const snap1 = tracker.onLoadingFinished('req-1', body1)
    assert.ok(snap1)
    assert.equal(snap1.isGenerating, false)
    assert.equal(snap1.latestText, 'Hello! How can I help?')
    assert.equal(snap1.latestError, null)
    assert.ok(snap1.latestDigest)

    // UpdatePrompt POST records lastSavedAt
    assert.equal(tracker.onRequestWillBeSent({ requestId: 'upd-1', url: updUrl, method: 'POST' }), 'update')
    const afterSave = tracker.onLoadingFinished('upd-1')
    assert.ok(afterSave?.lastSavedAt)

    // Turn 2 with identical reply text must produce a distinct digest
    assert.equal(tracker.onRequestWillBeSent({ requestId: 'req-2', url: genUrl, method: 'POST' }), 'generate')
    tracker.onResponseReceived({ requestId: 'req-2', status: 200 })
    const snap2 = tracker.onLoadingFinished('req-2', body1)
    assert.ok(snap2)
    assert.equal(snap2.latestText, 'Hello! How can I help?')
    assert.notEqual(snap2.latestDigest, snap1.latestDigest)

    // Loading failure records error cleanly
    tracker.onRequestWillBeSent({ requestId: 'req-3', url: genUrl, method: 'POST' })
    const failed = tracker.onLoadingFailed('req-3', 'net::ERR_CONNECTION_CLOSED')
    assert.equal(failed?.isGenerating, false)
    assert.equal(failed?.latestError, 'net::ERR_CONNECTION_CLOSED')

    tracker.reset()
    assert.equal(tracker.getSnapshot().latestDigest, null)
    assert.equal(tracker.getSnapshot().latestText, '')
  })
})
