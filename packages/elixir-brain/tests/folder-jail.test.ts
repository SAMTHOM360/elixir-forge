import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
import {
  BrainError,
  isPathInsideRoot,
  isSensitiveRelPath,
  normalizeRelPath,
  resolveJailedPath,
  shouldIgnoreRelPath
} from '../src/index.js'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

describe('folder-jail cross-OS security', () => {
  it('normalizes valid relative paths to POSIX and rejects escapes/drives/UNC', () => {
    assert.equal(normalizeRelPath('src\\brain.ts'), 'src/brain.ts')
    assert.equal(normalizeRelPath('./src/./types/contracts.ts/'), 'src/types/contracts.ts')
    assert.equal(normalizeRelPath('.'), '.')

    const badInputs = [
      '',
      '   ',
      '/etc/passwd',
      '~/secrets',
      'C:\\Windows\\System32',
      'd:foo.ts',
      '\\\\server\\share\\file.txt',
      '../outside.ts',
      'src/../../outside.ts',
      'src\0evil.ts'
    ]
    for (const bad of badInputs) {
      assert.throws(() => normalizeRelPath(bad), (err: unknown) => {
        return err instanceof BrainError && err.code === 'JAIL_VIOLATION'
      })
    }
  })

  it('prevents sibling prefix collisions and respects win32 case-insensitivity', () => {
    assert.equal(isPathInsideRoot('/workspace/app', '/workspace/app/src/index.ts', 'linux'), true)
    assert.equal(isPathInsideRoot('/workspace/app', '/workspace/app-evil/index.ts', 'linux'), false)
    assert.equal(
      isPathInsideRoot('C:\\Users\\Dev\\Repo', 'c:\\users\\dev\\repo\\src\\a.ts', 'win32'),
      true
    )
    assert.equal(
      isPathInsideRoot('C:\\Users\\Dev\\Repo', 'C:\\Users\\Dev\\Repo2\\a.ts', 'win32'),
      false
    )
  })

  it('blocks symlink escapes even for non-existent nested files and blocks internal dirs', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'eb-jail-root-'))
    const outside = await mkdtemp(path.join(os.tmpdir(), 'eb-jail-out-'))
    tempDirs.push(root, outside)

    await mkdir(path.join(root, 'src'), { recursive: true })
    await writeFile(path.join(outside, 'secret.txt'), 'top-secret', 'utf8')
    await symlink(outside, path.join(root, 'escape-link'))

    const ok = await resolveJailedPath(root, 'src/new-subdir/file.ts')
    assert.equal(ok.relPath, 'src/new-subdir/file.ts')

    await assert.rejects(
      () => resolveJailedPath(root, 'escape-link/nested/new-file.txt'),
      (err: unknown) => err instanceof BrainError && err.code === 'JAIL_VIOLATION'
    )

    await assert.rejects(
      () => resolveJailedPath(root, '.elixir-brain/events.jsonl'),
      (err: unknown) => err instanceof BrainError && err.code === 'JAIL_VIOLATION'
    )
    await assert.rejects(
      () => resolveJailedPath(root, '.git/config'),
      (err: unknown) => err instanceof BrainError && err.code === 'JAIL_VIOLATION'
    )
  })

  it('filters ignored directories and flags sensitive key/env files while allowing examples', () => {
    assert.equal(shouldIgnoreRelPath('node_modules/pkg/index.js'), true)
    assert.equal(shouldIgnoreRelPath('.elixir-brain/ledger.jsonl'), true)
    assert.equal(shouldIgnoreRelPath('src/brain.ts'), false)

    assert.equal(isSensitiveRelPath('.env'), true)
    assert.equal(isSensitiveRelPath('.env.production'), true)
    assert.equal(isSensitiveRelPath('certs/server.pem'), true)
    assert.equal(isSensitiveRelPath('.env.example'), false)
    assert.equal(isSensitiveRelPath('src/types/contracts.ts'), false)
  })
})
