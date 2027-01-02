import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { CanonicalEventLog, inferModelFamily } from '../src/index.js'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('CanonicalEventLog & cross-vendor replay', () => {
  it('infers model families accurately and isolates incompatible providerMeta tokens', async () => {
    assert.equal(inferModelFamily('google', 'gemini-3.5-flash-lite'), 'gemini-3.5')
    assert.equal(inferModelFamily('google', 'gemini-2.5-pro'), 'gemini-2.5')
    assert.equal(inferModelFamily('anthropic', 'claude-sonnet-4.5'), 'claude-4.5')

    const dir = await mkdtemp(path.join(os.tmpdir(), 'eb-events-'))
    tempDirs.push(dir)
    const log = new CanonicalEventLog(dir)
    await log.load()

    const e1 = await log.append({
      kind: 'user',
      sourceEngine: { vendor: 'google', model: 'gemini-3.0-pro' },
      payload: { text: 'Implement FolderJail' }
    })
    const e2 = await log.append({
      kind: 'assistant',
      sourceEngine: { vendor: 'google', model: 'gemini-3.0-pro' },
      providerMeta: {
        vendor: 'google',
        modelFamily: 'gemini-3.0',
        opaque: { thoughtSignature: 'opaque-sig-abc-123' }
      },
      payload: { text: 'Done implementing FolderJail.' }
    })
    assert.equal(e1.seq, 1)
    assert.equal(e2.seq, 2)

    // Reload from disk and verify continuity.
    const log2 = new CanonicalEventLog(dir)
    await log2.load()
    assert.equal(log2.getLatestSeq(), 2)

    // Same vendor + same model family preserves thoughtSignature.
    const sameFamily = log2.compileForEngine({ vendor: 'google', model: 'gemini-3.0-flash' })
    assert.equal(sameFamily[1]?.strippedProviderMeta, false)
    assert.deepEqual(sameFamily[1]?.providerMeta?.opaque, { thoughtSignature: 'opaque-sig-abc-123' })

    // Different Gemini family (3.0 -> 2.5) strips opaque thoughtSignature.
    const olderFamily = log2.compileForEngine({ vendor: 'google', model: 'gemini-2.5-pro' })
    assert.equal(olderFamily[1]?.strippedProviderMeta, true)
    assert.equal(olderFamily[1]?.providerMeta, undefined)

    // Different vendor (google -> anthropic) strips opaque thoughtSignature while keeping canonical payload.
    const claudeTurns = log2.compileForEngine({ vendor: 'anthropic', model: 'claude-sonnet-4.5' })
    assert.equal(claudeTurns[1]?.strippedProviderMeta, true)
    assert.equal(claudeTurns[1]?.providerMeta, undefined)
    assert.deepEqual(claudeTurns[1]?.payload, { text: 'Done implementing FolderJail.' })
  })
})
