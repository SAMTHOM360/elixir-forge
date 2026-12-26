import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  AdapterValidationError,
  detectRateLimitSignal,
  loadAdaptersFromDirs,
  saveCustomAdapter,
  validateSiteAdapter,
  type SiteAdapter
} from '../src/core/adapter-loader'
import {
  applyPatchHunks,
  buildElixirPromptInstructions,
  parseElixirBlocks
} from '../src/core/block-parser'

describe('adapter-loader', () => {
  it('loads and validates all starter adapters from repo adapters/ folder', async () => {
    const repoAdaptersDir = path.resolve(process.cwd(), 'adapters')
    const res = await loadAdaptersFromDirs([repoAdaptersDir])
    assert.equal(res.issues.length, 0)
    const ids = res.adapters.map((a) => a.id)
    for (const expectedId of ['ai-studio', 'chatgpt', 'claude', 'deepseek', 'gemini', 'glm', 'qwen']) {
      assert.equal(ids.includes(expectedId), true, `Missing starter adapter: ${expectedId}`)
      const adapter = res.adapters.find((a) => a.id === expectedId)
      assert.equal(typeof adapter?.maxInputChars, 'number', `Missing maxInputChars on ${expectedId}`)
      assert.equal((adapter?.maxInputChars ?? 0) >= 10000, true, `Unexpectedly low maxInputChars on ${expectedId}`)
    }
    // Template _template.json must be skipped automatically
    assert.equal(ids.includes('custom-example'), false)
  })

  it('rejects unsafe URLs and invalid IDs, and allows custom overrides', async () => {
    assert.throws(
      () =>
        validateSiteAdapter({
          schemaVersion: 1,
          id: 'bad id!',
          name: 'Bad',
          url: 'https://example.com',
          selectors: { input: 'a', sendButton: 'b', responseContainer: 'c' },
          limitKeywords: []
        }),
      AdapterValidationError
    )
    assert.throws(
      () =>
        validateSiteAdapter({
          schemaVersion: 1,
          id: 'bad-proto',
          name: 'Bad',
          url: 'javascript:alert(1)',
          selectors: { input: 'a', sendButton: 'b', responseContainer: 'c' },
          limitKeywords: []
        }),
      AdapterValidationError
    )

    const tempDir = await mkdtemp(path.join(tmpdir(), 'elixir-forge-adapters-'))
    try {
      const custom: SiteAdapter = {
        schemaVersion: 1,
        id: 'claude',
        name: 'Claude Custom Override',
        url: 'https://claude.ai/new',
        category: 'custom',
        enabled: true,
        authMode: 'webview-or-cdp',
        selectors: {
          input: 'textarea',
          sendButton: 'button',
          responseContainer: 'main',
          stopButton: ''
        },
        limitKeywords: ['message limit']
      }
      await saveCustomAdapter(tempDir, custom)
      await writeFile(path.join(tempDir, 'broken.json'), '{bad json', 'utf8')

      const loaded = await loadAdaptersFromDirs([
        path.resolve(process.cwd(), 'adapters'),
        tempDir
      ])
      assert.equal(loaded.issues.length, 1)
      const claude = loaded.adapters.find((a) => a.id === 'claude')
      assert.equal(claude?.name, 'Claude Custom Override')
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })

  it('detects rate-limit keywords case-insensitively', () => {
    const kw = detectRateLimitSignal('You have reached your Message Limit until 9 PM.', {
      limitKeywords: ['usage limit', 'message limit']
    })
    assert.equal(kw, 'message limit')
    assert.equal(detectRateLimitSignal('All good!', { limitKeywords: ['message limit'] }), null)
  })
})

describe('block-parser & patch application', () => {
  it('parses read, search, patch, and write blocks including nested fences', () => {
    const sample = [
      'Sure, let me inspect and update those files.',
      '',
      '```elixir-read',
      '- src/core/eol.ts',
      'src/shared/ipc.ts',
      '```',
      '',
      '```elixir-search',
      'query: StagingQueue',
      'include: *.ts',
      '```',
      '',
      '```elixir-patch path="src/core/eol.ts" summary="Add helper"',
      '<<<<<<< SEARCH',
      'return crlfMatches >= lfMatches ? \'crlf\' : \'lf\'',
      '=======',
      'return crlfMatches > lfMatches ? \'crlf\' : \'lf\'',
      '>>>>>>> REPLACE',
      '```',
      '',
      '````elixir-write path="docs/note.md" kind="create"',
      '# Note',
      '```ts',
      'const demo = 1',
      '```',
      '````',
      '',
      '```elixir-write path="old.txt" kind="delete"',
      '```'
    ].join('\n')

    const res = parseElixirBlocks(sample)
    assert.equal(res.errors.length, 0)
    assert.equal(res.commands.length, 5)

    assert.deepEqual(res.commands[0], {
      type: 'read',
      paths: ['src/core/eol.ts', 'src/shared/ipc.ts']
    })
    assert.deepEqual(res.commands[1], {
      type: 'search',
      query: 'StagingQueue',
      include: '*.ts'
    })
    assert.equal(res.commands[2]?.type, 'patch')
    assert.equal(res.commands[3]?.type, 'write')
    if (res.commands[3]?.type === 'write') {
      assert.equal(res.commands[3].kind, 'create')
      assert.equal(res.commands[3].content.includes('const demo = 1'), true)
    }
    assert.deepEqual(res.commands[4], {
      type: 'write',
      relPath: 'old.txt',
      kind: 'delete',
      content: '',
      summary: undefined
    })
  })

  it('rejects jail-escaping paths inside parsed blocks', () => {
    const bad = '```elixir-write path="../outside.ts" kind="create"\nhacked\n```'
    const res = parseElixirBlocks(bad)
    assert.equal(res.commands.length, 0)
    assert.equal(res.errors.length, 1)
  })

  it('applies SEARCH/REPLACE hunks cleanly and rejects ambiguous or missing matches', () => {
    const base = 'const a = 1\nconst b = 2  \nconst c = 3\n'
    const ok = applyPatchHunks(base, [
      { search: 'const b = 2', replace: 'const b = 20' },
      { search: 'const c = 3', replace: 'const c = 30' }
    ])
    assert.equal(ok.ok, true)
    if (ok.ok) {
      assert.equal(ok.content, 'const a = 1\nconst b = 20\nconst c = 30\n')
    }

    const missing = applyPatchHunks(base, [{ search: 'not here', replace: 'x' }])
    assert.equal(missing.ok, false)

    const dup = applyPatchHunks('dup\ndup\n', [{ search: 'dup', replace: 'one' }])
    assert.equal(dup.ok, false)
  })

  it('builds prompt instructions containing all four block tags', () => {
    const prompt = buildElixirPromptInstructions()
    assert.equal(prompt.includes('elixir-read'), true)
    assert.equal(prompt.includes('elixir-search'), true)
    assert.equal(prompt.includes('elixir-patch'), true)
    assert.equal(prompt.includes('elixir-write'), true)
  })
})
