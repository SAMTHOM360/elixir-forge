import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { applyEol, detectEol, normalizeToLf } from '../src/core/eol'
import {
  assertInsideJail,
  buildFileTree,
  isPathInsideRoot,
  isSensitiveFile,
  JailError,
  normalizeRelPath,
  parseLineRanges,
  readTextPreserveEol,
  shouldIgnoreEntry,
  sliceContentByLineRanges
} from '../src/core/workspace-jail'

describe('eol helpers', () => {
  it('detects lf and crlf accurately', () => {
    assert.equal(detectEol('hello world'), 'lf')
    assert.equal(detectEol('a\nb\nc\n'), 'lf')
    assert.equal(detectEol('a\r\nb\r\nc\r\n'), 'crlf')
    assert.equal(detectEol('a\r\nb\r\nc\n'), 'crlf')
    assert.equal(detectEol('a\nb\nc\r\n'), 'lf')
  })

  it('normalizes and applies target line endings', () => {
    assert.equal(normalizeToLf('a\r\nb\rc\n'), 'a\nb\nc\n')
    assert.equal(applyEol('a\nb\n', 'crlf'), 'a\r\nb\r\n')
    assert.equal(applyEol('a\r\nb\r\n', 'lf'), 'a\nb\n')
  })
})

describe('normalizeRelPath', () => {
  it('normalizes valid POSIX and Windows-style relative paths', () => {
    assert.equal(normalizeRelPath(''), '')
    assert.equal(normalizeRelPath('.'), '')
    assert.equal(normalizeRelPath('./src/index.ts'), 'src/index.ts')
    assert.equal(normalizeRelPath('src\\core\\eol.ts'), 'src/core/eol.ts')
    assert.equal(normalizeRelPath('src/foo/../bar.ts'), 'src/bar.ts')
  })

  it('rejects absolute paths, drive letters, null bytes, and parent escapes', () => {
    assert.throws(() => normalizeRelPath('/etc/passwd'), JailError)
    assert.throws(() => normalizeRelPath('C:\\Windows\\System32'), JailError)
    assert.throws(() => normalizeRelPath('\\\\server\\share\\file'), JailError)
    assert.throws(() => normalizeRelPath('../secret.txt'), JailError)
    assert.throws(() => normalizeRelPath('src/../../outside.ts'), JailError)
    assert.throws(() => normalizeRelPath('bad\0path.ts'), JailError)
  })
})

describe('isPathInsideRoot', () => {
  it('prevents sibling prefix collisions and handles win32 casing', () => {
    assert.equal(isPathInsideRoot('/tmp/repo', '/tmp/repo', 'linux'), true)
    assert.equal(isPathInsideRoot('/tmp/repo', '/tmp/repo/src/a.ts', 'linux'), true)
    assert.equal(isPathInsideRoot('/tmp/repo', '/tmp/repo-evil/a.ts', 'linux'), false)
    assert.equal(isPathInsideRoot('C:\\Repo', 'c:\\repo\\src\\a.ts', 'win32'), true)
    assert.equal(isPathInsideRoot('C:\\Repo', 'C:\\Repo2\\a.ts', 'win32'), false)
  })
})

describe('ignore and sensitive file filters', () => {
  it('ignores heavy VCS/build dirs and OS junk files', () => {
    assert.equal(shouldIgnoreEntry('.git', 'dir'), true)
    assert.equal(shouldIgnoreEntry('node_modules', 'dir'), true)
    assert.equal(shouldIgnoreEntry('src', 'dir'), false)
    assert.equal(shouldIgnoreEntry('.DS_Store', 'file'), true)
    assert.equal(shouldIgnoreEntry('Thumbs.db', 'file'), true)
    assert.equal(shouldIgnoreEntry('index.ts', 'file'), false)
  })

  it('flags sensitive files while allowing safe env examples', () => {
    assert.equal(isSensitiveFile('.env'), true)
    assert.equal(isSensitiveFile('.env.local'), true)
    assert.equal(isSensitiveFile('private.key'), true)
    assert.equal(isSensitiveFile('id_rsa'), true)
    assert.equal(isSensitiveFile('my-secret.json'), true)
    assert.equal(isSensitiveFile('.env.example'), false)
    assert.equal(isSensitiveFile('.env.template'), false)
    assert.equal(isSensitiveFile('README.md'), false)
  })
})

describe('filesystem jail operations', () => {
  it('blocks traversal & symlink escapes, filters tree, and preserves EOL on read', async () => {
    const base = await mkdtemp(path.join(tmpdir(), 'elixir-forge-jail-'))
    const root = path.join(base, 'workspace')
    const outside = path.join(base, 'outside')

    try {
      await mkdir(path.join(root, 'src'), { recursive: true })
      await mkdir(path.join(root, 'node_modules', 'pkg'), { recursive: true })
      await mkdir(outside, { recursive: true })

      await writeFile(path.join(root, 'src', 'win.ts'), 'line1\r\nline2\r\n', 'utf8')
      await writeFile(path.join(root, 'src', 'unix.ts'), 'line1\nline2\n', 'utf8')
      await writeFile(path.join(root, '.env'), 'API_KEY=nope\n', 'utf8')
      await writeFile(path.join(root, 'bin.dat'), Buffer.from([0x01, 0x00, 0x02]))
      await writeFile(path.join(root, 'node_modules', 'pkg', 'index.js'), 'ignored', 'utf8')
      await writeFile(path.join(outside, 'secret.txt'), 'TOP_SECRET', 'utf8')

      let symlinkCreated = false
      try {
        await symlink(path.join(outside, 'secret.txt'), path.join(root, 'escape.txt'))
        symlinkCreated = true
      } catch {
        // Symlink creation may require elevated privileges on some Windows setups.
      }

      const okExisting = await assertInsideJail(root, 'src/win.ts')
      assert.equal(okExisting.relPath, 'src/win.ts')

      const okFuture = await assertInsideJail(root, 'src/new-dir/future.ts')
      assert.equal(okFuture.relPath, 'src/new-dir/future.ts')

      await assert.rejects(() => assertInsideJail(root, '../outside/secret.txt'), JailError)

      if (symlinkCreated) {
        await assert.rejects(() => assertInsideJail(root, 'escape.txt'), JailError)
      }

      const tree = await buildFileTree(root)
      assert.equal(tree.entries[0]?.kind, 'dir')
      assert.equal(tree.entries[0]?.name, 'src')
      const topNames = tree.entries.map((e) => e.name)
      assert.equal(topNames.includes('node_modules'), false)
      assert.equal(topNames.includes('escape.txt'), false)
      const envNode = tree.entries.find((e) => e.name === '.env')
      assert.equal(envNode?.sensitive, true)

      const capped = await buildFileTree(root, { maxEntries: 2 })
      assert.equal(capped.truncated, true)

      const winFile = await readTextPreserveEol(root, 'src/win.ts')
      assert.equal(winFile.eol, 'crlf')
      assert.equal(winFile.content, 'line1\r\nline2\r\n')

      const unixFile = await readTextPreserveEol(root, 'src/unix.ts')
      assert.equal(unixFile.eol, 'lf')

      await assert.rejects(() => readTextPreserveEol(root, 'bin.dat'), JailError)
      await assert.rejects(() => readTextPreserveEol(root, 'src/unix.ts', 4), JailError)
    } finally {
      await rm(base, { recursive: true, force: true })
    }
  })
})

describe('line-range context slicing', () => {
  it('merges overlapping ranges, clamps bounds, and preserves original 1-based line numbers', () => {
    assert.deepEqual(parseLineRanges('2-4, 3-6, 99', 10), [
      { start: 2, end: 6 },
      { start: 10, end: 10 }
    ])

    const content = ['a', 'b', 'c', 'd', 'e'].join('\n')
    const sliced = sliceContentByLineRanges(content, '2-3, 5')
    assert.equal(sliced.totalLines, 5)
    assert.equal(
      sliced.sliced,
      '// [lines 2-3 of 5]\n2: b\n3: c\n\n// [lines 5-5 of 5]\n5: e'
    )
  })
})
