import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, unlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { BrainError, FileFreshnessIndex } from '../src/index.js'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('FileFreshnessIndex SHA-256 verification', () => {
  it('detects untracked, fresh, stale, and deleted states deterministically', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'eb-fresh-'))
    tempDirs.push(root)
    const brainDir = path.join(root, '.elixir-brain')
    await mkdir(path.join(root, 'src'), { recursive: true })
    await writeFile(path.join(root, 'src', 'app.ts'), 'export const v = 1\n', 'utf8')

    const index = new FileFreshnessIndex(root, brainDir)
    await index.load()

    const before = await index.checkFile('src/app.ts')
    assert.equal(before.status, 'untracked')
    assert.ok(before.diskSha256)

    await index.markRead('src\\app.ts', 1, { symbolSha256: 'sym-1' })
    const afterRead = await index.checkFile('src/app.ts')
    assert.equal(afterRead.status, 'fresh')
    assert.equal(afterRead.symbolSha256, 'sym-1')

    // External human/tool edit makes indexed hash stale.
    await writeFile(path.join(root, 'src', 'app.ts'), 'export const v = 2\n', 'utf8')
    const staleCheck = await index.checkFile('src/app.ts')
    assert.equal(staleCheck.status, 'stale')
    assert.notEqual(staleCheck.diskSha256, staleCheck.indexedSha256)

    const alerts = await index.getStaleAlerts()
    assert.equal(alerts.length, 1)
    assert.equal(alerts[0]?.relPath, 'src/app.ts')

    // AI edits and re-indexes -> fresh again across restarts.
    await index.markEdited('src/app.ts', 2, 'ai', { symbolSha256: 'sym-2' })
    const reloaded = new FileFreshnessIndex(root, brainDir)
    await reloaded.load()
    const freshAgain = await reloaded.checkFile('src/app.ts')
    assert.equal(freshAgain.status, 'fresh')
    assert.equal(freshAgain.lastEditor, 'ai')
    assert.equal(freshAgain.symbolSha256, 'sym-2')

    // Deleting file on disk surfaces 'deleted' alert.
    await unlink(path.join(root, 'src', 'app.ts'))
    const deletedCheck = await reloaded.checkFile('src/app.ts')
    assert.equal(deletedCheck.status, 'deleted')

    await assert.rejects(
      () => reloaded.checkFile('../outside.ts'),
      (err: unknown) => err instanceof BrainError && err.code === 'JAIL_VIOLATION'
    )
  })

  it('clears stale symbolSha256 when markRead() sees changed content without a new symbol hash', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'eb-fresh-sym-'))
    tempDirs.push(root)
    const brainDir = path.join(root, '.elixir-brain')
    await mkdir(path.join(root, 'src'), { recursive: true })
    const filePath = path.join(root, 'src', 'sym.ts')
    await writeFile(filePath, 'export const a = 1\n', 'utf8')

    const index = new FileFreshnessIndex(root, brainDir)
    await index.load()

    await index.markRead('src/sym.ts', 5, { symbolSha256: 'old-sym-hash' })
    assert.equal(index.getEntry('src/sym.ts')?.symbolSha256, 'old-sym-hash')
    assert.equal(index.getMaxObservedSeq(), 5)

    // Unchanged content preserves previous symbolSha256.
    await index.markRead('src/sym.ts', 6)
    assert.equal(index.getEntry('src/sym.ts')?.symbolSha256, 'old-sym-hash')
    assert.equal(index.getMaxObservedSeq(), 6)

    // Changed content without a new symbolSha256 clears the stale symbol hash.
    await writeFile(filePath, 'export const a = 2\n', 'utf8')
    await index.markRead('src/sym.ts', 7)
    assert.equal(index.getEntry('src/sym.ts')?.symbolSha256, undefined)
    assert.equal(index.getMaxObservedSeq(), 7)
  })
})
