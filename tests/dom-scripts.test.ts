import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseElixirBlocks } from '../src/core/block-parser'
import { buildExtractResponseScript, buildInjectPromptScript } from '../src/core/dom-scripts'
import { searchInWorkspace } from '../src/core/workspace-jail'

describe('body-header block parsing for rendered web chats', () => {
  it('parses elixir-patch and elixir-write using body headers without fence attributes', () => {
    const rendered = [
      '```elixir-patch',
      'path: src/demo.ts',
      'summary: Bump version',
      '<<<<<<< SEARCH',
      'export const v = 1',
      '=======',
      'export const v = 2',
      '>>>>>>> REPLACE',
      '```',
      '',
      '```elixir-write',
      'path: docs/new.md',
      'kind: create',
      'summary: Add note',
      '---',
      '# Hello',
      '```'
    ].join('\n')

    const res = parseElixirBlocks(rendered)
    assert.equal(res.errors.length, 0)
    assert.equal(res.commands.length, 2)
    assert.equal(res.commands[0]?.type, 'patch')
    if (res.commands[0]?.type === 'patch') {
      assert.equal(res.commands[0].relPath, 'src/demo.ts')
      assert.equal(res.commands[0].summary, 'Bump version')
      assert.equal(res.commands[0].hunks.length, 1)
    }
    assert.equal(res.commands[1]?.type, 'write')
    if (res.commands[1]?.type === 'write') {
      assert.equal(res.commands[1].relPath, 'docs/new.md')
      assert.equal(res.commands[1].kind, 'create')
      assert.equal(res.commands[1].content, '# Hello')
    }
  })
})

describe('searchInWorkspace', () => {
  it('finds literal matches inside jail while skipping sensitive and ignored files', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'elixir-forge-search-'))
    try {
      await mkdir(path.join(root, 'src'), { recursive: true })
      await mkdir(path.join(root, 'node_modules'), { recursive: true })
      await writeFile(path.join(root, 'src', 'a.ts'), 'export const MAGIC_TOKEN = 42\n', 'utf8')
      await writeFile(path.join(root, 'README.md'), 'Not a ts file MAGIC_TOKEN\n', 'utf8')
      await writeFile(path.join(root, '.env'), 'SECRET=MAGIC_TOKEN\n', 'utf8')
      await writeFile(path.join(root, 'node_modules', 'dep.ts'), 'MAGIC_TOKEN\n', 'utf8')

      const all = await searchInWorkspace(root, 'magic_token')
      assert.equal(all.matches.length, 2)
      assert.equal(all.matches.some((m) => m.relPath === '.env'), false)

      const tsOnly = await searchInWorkspace(root, 'MAGIC_TOKEN', { include: '*.ts' })
      assert.equal(tsOnly.matches.length, 1)
      assert.equal(tsOnly.matches[0]?.relPath, 'src/a.ts')
      assert.equal(tsOnly.matches[0]?.line, 1)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('dom-scripts builders', () => {
  it('generates valid JS syntax for prompt injection and response extraction', () => {
    const injectJs = buildInjectPromptScript(
      { input: 'textarea', sendButton: "button[type='submit']" },
      'Hello "world"\nline2',
      true
    )
    const extractJs = buildExtractResponseScript({
      responseContainer: 'main',
      stopButton: "button[aria-label*='Stop']"
    })
    // Verify generated JS parses cleanly without SyntaxError
    new Function(injectJs)
    new Function(extractJs)
    assert.equal(injectJs.includes('execCommand'), true)
    assert.equal(extractJs.includes('language-(elixir-'), true)
  })

  it('extracts only the last visible response container and reconstructs sibling-header elixir-read blocks', () => {
    const extractJs = buildExtractResponseScript({
      responseContainer: '.assistant-msg, main',
      stopButton: "button[aria-label='Stop']"
    })

    const olderMsg = {
      innerText: 'old reply',
      getBoundingClientRect: () => ({ width: 200, height: 40 }),
      querySelectorAll: () => []
    }
    const latestPre = {
      className: '',
      previousElementSibling: { innerText: 'elixir-read' },
      parentElement: null,
      querySelector: () => ({ className: '', innerText: 'src/App.tsx', textContent: 'src/App.tsx' })
    }
    const latestMsg = {
      innerText: 'Let me read that file first.',
      getBoundingClientRect: () => ({ width: 300, height: 60 }),
      querySelectorAll: (sel: string) => (sel === 'pre' ? [latestPre] : [])
    }

    const g = globalThis as unknown as Record<string, unknown>
    const prevDoc = g.document
    try {
      g.document = {
        body: olderMsg,
        querySelectorAll: (sel: string) => {
          if (sel === '.assistant-msg') return [olderMsg, latestMsg]
          return []
        }
      }
      const out = new Function(`return (${extractJs})`)() as {
        ok: boolean
        isGenerating: boolean
        pageText: string
        reconstructedBlocksText: string
      }
      assert.equal(out.ok, true)
      assert.equal(out.isGenerating, false)
      assert.equal(out.pageText, 'Let me read that file first.')
      assert.equal(out.reconstructedBlocksText.includes('```elixir-read\nsrc/App.tsx\n```'), true)
    } finally {
      g.document = prevDoc
    }
  })
})
