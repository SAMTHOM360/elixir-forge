import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { loadAdaptersFromDirs, validateSiteAdapter } from '../src/core/adapter-loader'
import { parseElixirBlocks } from '../src/core/block-parser'
import {
  buildApplyEngineControlsScript,
  buildAttachFileScript,
  buildExtractResponseScript,
  buildInjectPromptScript,
  buildReadEngineControlsScript,
  resolveAttachmentType
} from '../src/core/dom-scripts'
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

  it('validates supported attachment types and generates DataTransfer paste script', async () => {
    assert.deepEqual(resolveAttachmentType('notes/overflow-init.txt'), {
      mimeType: 'text/plain',
      isText: true
    })
    assert.deepEqual(resolveAttachmentType('img/shot.PNG'), {
      mimeType: 'image/png',
      isText: false
    })
    assert.deepEqual(resolveAttachmentType('doc/spec.pdf'), {
      mimeType: 'application/pdf',
      isText: false
    })
    assert.throws(() => resolveAttachmentType('bin/payload.exe'), /Unsupported attachment type/i)

    const attachJs = buildAttachFileScript(
      { input: 'textarea' },
      {
        fileName: 'overflow-init.txt',
        mimeType: 'text/plain',
        base64Data: Buffer.from('hello overflow', 'utf8').toString('base64')
      }
    )
    new Function(attachJs)

    const g = globalThis as unknown as Record<string, unknown>
    const prev = {
      document: g.document,
      DataTransfer: g.DataTransfer,
      ClipboardEvent: g.ClipboardEvent,
      DragEvent: g.DragEvent,
      File: g.File
    }
    try {
      let pastedFileName = ''
      const fakeInput = {
        tagName: 'TEXTAREA',
        getBoundingClientRect: () => ({ width: 200, height: 40 }),
        focus: () => {},
        dispatchEvent: (evt: { type: string; clipboardData?: { files?: Array<{ name: string }> } }) => {
          if (evt.type === 'paste' && evt.clipboardData?.files?.[0]) {
            pastedFileName = evt.clipboardData.files[0].name
            return false // defaultPrevented = true
          }
          return true
        },
        querySelectorAll: () => []
      }
      g.DataTransfer = class {
        files: unknown[] = []
        items = {
          add: (f: unknown) => {
            this.files.push(f)
          }
        }
      }
      g.File = class {
        name: string
        constructor(_parts: unknown[], name: string) {
          this.name = name
        }
      }
      g.ClipboardEvent = class {
        type: string
        clipboardData: unknown
        constructor(type: string, init?: { clipboardData?: unknown }) {
          this.type = type
          this.clipboardData = init?.clipboardData
        }
      }
      g.DragEvent = class {
        type: string
        constructor(type: string) {
          this.type = type
        }
      }
      g.document = {
        body: { innerText: '' },
        querySelectorAll: (sel: string) => (sel === 'textarea' ? [fakeInput] : [])
      }

      const res = await (new Function(`return (${attachJs})`)() as Promise<{
        ok: boolean
        method: string
        confirmed: boolean
        fileName: string
      }>)
      assert.equal(res.ok, true)
      assert.equal(res.method, 'paste')
      assert.equal(res.confirmed, true)
      assert.equal(pastedFileName, 'overflow-init.txt')
    } finally {
      g.document = prev.document
      g.DataTransfer = prev.DataTransfer
      g.ClipboardEvent = prev.ClipboardEvent
      g.DragEvent = prev.DragEvent
      g.File = prev.File
    }
  })

  it('validates adapter controls metadata and runs read/apply engine control scripts', async () => {
    const loaded = await loadAdaptersFromDirs([path.resolve('adapters')])
    const aiStudio = loaded.adapters.find((a) => a.id === 'ai-studio')
    const claude = loaded.adapters.find((a) => a.id === 'claude')
    const chatgpt = loaded.adapters.find((a) => a.id === 'chatgpt')
    assert.equal(aiStudio?.controls?.thinkingMode, 'levels')
    assert.equal(aiStudio?.controls?.supportsTemperature, false)
    assert.equal(claude?.controls?.thinkingLabel, 'Effort')
    assert.equal(chatgpt?.controls?.thinkingMode, 'toggle')

    assert.throws(() =>
      validateSiteAdapter({
        schemaVersion: 1,
        id: 'bad-ctrl',
        name: 'Bad Ctrl',
        url: 'https://example.com',
        selectors: { input: 'textarea', sendButton: 'button', responseContainer: 'main', stopButton: '' },
        limitKeywords: [],
        controls: { thinkingMode: 'none', temperatureMin: 2, temperatureMax: 1 }
      })
    )

    const controls = { ...aiStudio!.controls!, supportsTemperature: true }
    const readJs = buildReadEngineControlsScript(controls)
    const applyJs = buildApplyEngineControlsScript(controls, {
      thinkingLevel: 'High',
      temperature: 0.4,
      systemPrompt: 'Be concise.'
    })
    new Function(readJs)
    new Function(applyJs)

    const g = globalThis as unknown as Record<string, unknown>
    const prevDoc = g.document
    const prevInput = g.HTMLInputElement
    const prevTextarea = g.HTMLTextAreaElement
    try {
      let clickedTrigger = false
      let clickedHigh = false
      const tempEl = { tagName: 'INPUT', value: '1', dispatchEvent: () => true }
      const sysEl = { tagName: 'TEXTAREA', value: '', dispatchEvent: () => true }
      const thinkTrigger = {
        textContent: 'Medium',
        click: () => {
          clickedTrigger = true
        }
      }
      const highOption = {
        textContent: 'High',
        click: () => {
          clickedHigh = true
          thinkTrigger.textContent = 'High'
        }
      }
      g.HTMLInputElement = class {}
      g.HTMLTextAreaElement = class {}
      g.document = {
        querySelector: (sel: string) => {
          if (sel.includes('ms-thinking-level')) return thinkTrigger
          if (sel.includes('Temperature')) return tempEl
          if (sel.includes('System instructions')) return sysEl
          return null
        },
        querySelectorAll: (sel: string) => {
          if (sel === "[role='option']") return [highOption]
          return []
        }
      }

      const applied = await (new Function(`return (${applyJs})`)() as Promise<{
        ok: boolean
        applied: string[]
        current: { thinkingLevel?: string; temperature?: number; systemPrompt?: string }
      }>)
      assert.equal(applied.ok, true)
      assert.equal(clickedTrigger, true)
      assert.equal(clickedHigh, true)
      assert.equal(tempEl.value, '0.4')
      assert.equal(sysEl.value, 'Be concise.')

      const readBack = new Function(`return (${readJs})`)() as {
        thinkingLevel?: string
        temperature?: number
        systemPrompt?: string
      }
      assert.equal(readBack.thinkingLevel, 'High')
      assert.equal(readBack.temperature, 0.4)
      assert.equal(readBack.systemPrompt, 'Be concise.')
    } finally {
      g.document = prevDoc
      g.HTMLInputElement = prevInput
      g.HTMLTextAreaElement = prevTextarea
    }
  })
})
