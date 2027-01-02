import assert from 'node:assert/strict'
import { appendFile, mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { appendJsonlLine, atomicWriteJson, readJsonlSafe, readJsonSafe } from '../src/index.js'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('atomic-jsonl storage', () => {
  it('writes JSON atomically and returns fallback on ENOENT', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'eb-atomic-'))
    tempDirs.push(dir)
    const target = path.join(dir, 'nested', 'state.json')

    const missing = await readJsonSafe(target, { ok: false })
    assert.deepEqual(missing, { ok: false })

    await atomicWriteJson(target, { schemaVersion: 1, items: ['a', 'b'] })
    const loaded = await readJsonSafe<{ schemaVersion: number; items: string[] }>(target, {
      schemaVersion: 0,
      items: []
    })
    assert.deepEqual(loaded, { schemaVersion: 1, items: ['a', 'b'] })
  })

  it('serializes concurrent JSONL appends and isolates corrupt crash lines cleanly', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'eb-jsonl-'))
    tempDirs.push(dir)
    const logPath = path.join(dir, 'events.jsonl')

    await Promise.all(
      Array.from({ length: 25 }, (_, idx) => appendJsonlLine(logPath, { seq: idx + 1, ok: true }))
    )
    // Simulate abrupt mid-write crash tail.
    await appendFile(logPath, '{"seq": 26, "broken": ', 'utf8')

    const res = await readJsonlSafe<{ seq: number; ok: boolean }>(logPath)
    assert.equal(res.records.length, 25)
    assert.equal(res.corruptLines.length, 1)
    assert.equal(res.corruptLines[0]?.lineNumber, 26)
    const seqs = new Set(res.records.map((r) => r.seq))
    assert.equal(seqs.size, 25)
  })
})
