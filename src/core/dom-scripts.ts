import type { SiteAdapterControls, SiteAdapterSelectors } from './adapter-loader'

interface DomElementLike {
  tagName?: string
  className?: string
  disabled?: boolean
  value?: string
  innerText?: string
  textContent?: string | null
  focus?: () => void
  click?: () => void
  getAttribute?: (name: string) => string | null
  getBoundingClientRect: () => { width: number; height: number }
  dispatchEvent: (evt: Event) => boolean
  parentElement?: DomElementLike | null
  previousElementSibling?: DomElementLike | null
  shadowRoot?: { querySelectorAll: (sel: string) => ArrayLike<DomElementLike> } | null
  querySelector: (sel: string) => DomElementLike | null
  querySelectorAll: (sel: string) => ArrayLike<DomElementLike>
}

interface FileInputLike extends DomElementLike {
  files?: unknown
  accept?: string
}

interface BrowserGlobalLike {
  location?: { href?: string }
  document: {
    body: DomElementLike | null
    documentElement?: DomElementLike | null
    querySelectorAll: (sel: string) => ArrayLike<DomElementLike>
    createRange: () => { selectNodeContents: (el: DomElementLike) => void }
    execCommand: (cmd: string, showUi: boolean, value: string) => boolean
  }
  getComputedStyle?: (el: DomElementLike) => { display?: string; visibility?: string }
  getSelection: () => { removeAllRanges: () => void; addRange: (r: unknown) => void } | null
  HTMLTextAreaElement: new () => DomElementLike
  HTMLInputElement: new () => DomElementLike
  InputEvent: new (type: string, init?: { bubbles?: boolean; data?: string; inputType?: string }) => Event
  DataTransfer: new () => { items: { add: (file: unknown) => void }; files: unknown }
  File: new (parts: unknown[], name: string, opts?: { type?: string; lastModified?: number }) => unknown
  ClipboardEvent: new (
    type: string,
    init?: { bubbles?: boolean; cancelable?: boolean; clipboardData?: unknown }
  ) => Event & { clipboardData?: unknown }
  DragEvent: new (
    type: string,
    init?: { bubbles?: boolean; cancelable?: boolean; dataTransfer?: unknown }
  ) => Event & { dataTransfer?: unknown }
  atob: (b64: string) => string
}

async function browserInjectPrompt(cfg: {
  inputSelector: string
  sendSelector: string
  promptText: string
  autoSend: boolean
}): Promise<{ ok: boolean; sent: boolean; reason?: string; currentHref?: string }> {
  const g = globalThis as unknown as BrowserGlobalLike
  const doc = g.document

  const isVisible = (el: DomElementLike | null): boolean => {
    if (!el) return false
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0
  }

  const queryDeep = (root: { querySelectorAll: (sel: string) => ArrayLike<DomElementLike> }, sel: string): DomElementLike[] => {
    const results: DomElementLike[] = []
    try {
      results.push(...Array.from(root.querySelectorAll(sel)))
    } catch {
      // Ignore invalid selector on this root
    }
    try {
      const hosts = Array.from(root.querySelectorAll('*'))
      for (const host of hosts) {
        if (host.shadowRoot) {
          results.push(...queryDeep(host.shadowRoot, sel))
        }
      }
    } catch {
      // Ignore shadow traversal issues
    }
    return results
  }

  const findVisible = (selectorList: string): DomElementLike | null => {
    if (!selectorList) return null
    const parts = selectorList
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    for (const sel of parts) {
      const matches = queryDeep(doc, sel)
      const vis = matches.find(isVisible)
      if (vis) return vis
    }
    return null
  }

  const inputEl =
    findVisible(cfg.inputSelector) ||
    findVisible(
      "textarea, [contenteditable='true'], [contenteditable=''], [contenteditable='plaintext-only'], [role='textbox']"
    )
  if (!inputEl) {
    return {
      ok: false,
      sent: false,
      reason: 'Input element not found for selector: ' + cfg.inputSelector,
      currentHref: g.location?.href
    }
  }

  inputEl.focus?.()
  const tag = (inputEl.tagName || '').toUpperCase()
  if (tag === 'TEXTAREA' || tag === 'INPUT') {
    const proto =
      tag === 'TEXTAREA' ? g.HTMLTextAreaElement.prototype : g.HTMLInputElement.prototype
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value')
    if (descriptor && descriptor.set) {
      descriptor.set.call(inputEl, cfg.promptText)
    } else {
      inputEl.value = cfg.promptText
    }
    try {
      inputEl.dispatchEvent(
        new g.InputEvent('input', {
          bubbles: true,
          data: cfg.promptText,
          inputType: 'insertText'
        })
      )
    } catch {
      inputEl.dispatchEvent(new Event('input', { bubbles: true }))
    }
    inputEl.dispatchEvent(new Event('change', { bubbles: true }))
    inputEl.dispatchEvent(new Event('keyup', { bubbles: true }))
  } else {
    try {
      const sel = g.getSelection()
      const range = doc.createRange()
      range.selectNodeContents(inputEl)
      sel?.removeAllRanges()
      sel?.addRange(range)
      const okExec = doc.execCommand('insertText', false, cfg.promptText)
      if (!okExec) {
        inputEl.textContent = cfg.promptText
        inputEl.dispatchEvent(
          new g.InputEvent('input', {
            bubbles: true,
            data: cfg.promptText,
            inputType: 'insertText'
          })
        )
      }
    } catch {
      inputEl.textContent = cfg.promptText
      inputEl.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }

  if (!cfg.autoSend) {
    return { ok: true, sent: false }
  }

  let sendEl: DomElementLike | null = null
  for (let i = 0; i < 9; i += 1) {
    await new Promise((r) => setTimeout(r, 100))
    const candidate = findVisible(cfg.sendSelector)
    if (candidate && !candidate.disabled && candidate.getAttribute?.('aria-disabled') !== 'true') {
      sendEl = candidate
      break
    }
    sendEl = candidate
  }
  if (!sendEl || sendEl.disabled || sendEl.getAttribute?.('aria-disabled') === 'true') {
    return {
      ok: true,
      sent: false,
      reason: !sendEl
        ? 'Prompt inserted, but Send button was not found for selector: ' + cfg.sendSelector
        : 'Prompt inserted, but Send button stayed disabled.'
    }
  }
  sendEl.click?.()
  return { ok: true, sent: true }
}

function browserExtractResponse(cfg: {
  responseSelector: string
  stopSelector: string
}): {
  ok: boolean
  isGenerating: boolean
  pageText: string
  reconstructedBlocksText: string
} {
  const g = globalThis as unknown as BrowserGlobalLike
  const doc = g.document

  const hasLayoutViewport = (() => {
    try {
      const rootRect = doc.documentElement?.getBoundingClientRect?.()
      return Boolean(rootRect && rootRect.width > 0 && rootRect.height > 0)
    } catch {
      return true
    }
  })()

  const isVisible = (el: DomElementLike | null): boolean => {
    if (!el) return false
    if (el.getAttribute?.('aria-hidden') === 'true') return false
    const style = g.getComputedStyle?.(el)
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false
    if (hasLayoutViewport) {
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0
    }
    return true
  }

  const findVisible = (selectorList: string): DomElementLike | null => {
    if (!selectorList) return null
    const parts = selectorList
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    for (const sel of parts) {
      try {
        const vis = Array.from(doc.querySelectorAll(sel)).find(isVisible)
        if (vis) return vis
      } catch {
        // Ignore invalid selector fragment.
      }
    }
    return null
  }

  const findLastByPriority = (selectorList: string): DomElementLike | null => {
    if (!selectorList) return null
    const parts = selectorList.split(',').map((s) => s.trim()).filter(Boolean)
    for (const sel of parts) {
      try {
        const all = Array.from(doc.querySelectorAll(sel)).filter(isVisible)
        if (all.length > 0) return all[all.length - 1]
      } catch {
        // Ignore invalid selector fragments and continue to next fallback.
      }
    }
    return null
  }

  const stopEl = cfg.stopSelector ? findVisible(cfg.stopSelector) : null
  const isGenerating = Boolean(stopEl && isVisible(stopEl))

  const container = findLastByPriority(cfg.responseSelector) || doc.body
  const pageText = (container?.innerText || container?.textContent || '').trim()

  const reconstructed: string[] = []
  const preNodes = container ? Array.from(container.querySelectorAll('pre')) : []
  for (const pre of preNodes) {
    const codeEl = pre.querySelector('code') || pre
    const codeText = (codeEl.innerText || codeEl.textContent || '').replace(/\r\n/g, '\n')
    if (!codeText.trim()) continue

    const cls = ((codeEl.className || '') + ' ' + (pre.className || '')).toLowerCase()
    const headerHint = (
      (pre.previousElementSibling?.innerText || '') +
      ' ' +
      (pre.parentElement?.previousElementSibling?.innerText || '')
    )
      .slice(0, 120)
      .toLowerCase()
    let tag = ''
    const clsMatch = /language-(elixir-(?:read|search|write|patch))\b/.exec(cls)
    const headerMatch = /\b(elixir-(?:read|search|write|patch))\b/.exec(headerHint)
    if (clsMatch) {
      tag = clsMatch[1]
    } else if (headerMatch) {
      tag = headerMatch[1]
    } else if (codeText.includes('"mcp_action"') && codeText.includes('"call"')) {
      tag = 'json'
    } else if (codeText.includes('<<<<<<< SEARCH') && /^\s*path\s*:/m.test(codeText)) {
      tag = 'elixir-patch'
    } else if (
      /^\s*path\s*:/m.test(codeText) &&
      (/^\s*kind\s*:/m.test(codeText) || /^\s*---\s*$/m.test(codeText))
    ) {
      tag = 'elixir-write'
    } else if (/^\s*query\s*:/m.test(codeText)) {
      tag = 'elixir-search'
    }
    if (!tag) continue

    const tickRe = new RegExp(String.fromCharCode(96) + '{3,}', 'g')
    const maxTicks = (codeText.match(tickRe) || []).reduce((m, t) => Math.max(m, t.length), 2)
    const fence = String.fromCharCode(96).repeat(Math.max(3, maxTicks + 1))
    reconstructed.push(fence + tag + '\n' + codeText + '\n' + fence)
  }

  return {
    ok: true,
    isGenerating,
    pageText,
    reconstructedBlocksText: reconstructed.join('\n\n')
  }
}

/**
 * Builds an async self-contained browser JS script that injects prompt text into
 * either a <textarea>/<input> or a contenteditable editor and optionally clicks Send.
 */
export function buildInjectPromptScript(
  selectors: Pick<SiteAdapterSelectors, 'input' | 'sendButton'>,
  promptText: string,
  autoSend: boolean
): string {
  const cfg = JSON.stringify({
    inputSelector: selectors.input,
    sendSelector: selectors.sendButton,
    promptText,
    autoSend
  })
  return `(${browserInjectPrompt.toString()})(${cfg})`
}

/**
 * Builds a browser JS script that extracts text and reconstructs fenced
 * elixir-read/search/write/patch blocks from rendered <pre><code> elements.
 */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024

const SUPPORTED_ATTACHMENT_MIME: Record<string, { mimeType: string; isText: boolean }> = {
  '.txt': { mimeType: 'text/plain', isText: true },
  '.png': { mimeType: 'image/png', isText: false },
  '.jpg': { mimeType: 'image/jpeg', isText: false },
  '.jpeg': { mimeType: 'image/jpeg', isText: false },
  '.webp': { mimeType: 'image/webp', isText: false },
  '.gif': { mimeType: 'image/gif', isText: false },
  '.pdf': { mimeType: 'application/pdf', isText: false }
}

export function resolveAttachmentType(relPath: string): { mimeType: string; isText: boolean } {
  const lower = relPath.trim().toLowerCase()
  const dot = lower.lastIndexOf('.')
  const ext = dot >= 0 ? lower.slice(dot) : ''
  const meta = SUPPORTED_ATTACHMENT_MIME[ext]
  if (!meta) {
    throw new Error(
      `Unsupported attachment type "${ext || 'unknown'}". Supported: TXT, PNG, JPEG, WebP, GIF, PDF.`
    )
  }
  return meta
}

export interface AttachFileBrowserResult {
  ok: boolean
  method: 'paste' | 'drop' | 'file-input' | 'none'
  confirmed: boolean
  fileName: string
  reason?: string
}

async function browserAttachFile(cfg: {
  inputSelector: string
  fileName: string
  mimeType: string
  base64Data: string
}): Promise<AttachFileBrowserResult> {
  const g = globalThis as unknown as BrowserGlobalLike
  const doc = g.document

  const isVisible = (el: DomElementLike | null): boolean => {
    if (!el) return false
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0
  }

  const queryDeep = (
    root: { querySelectorAll: (sel: string) => ArrayLike<DomElementLike> },
    sel: string
  ): DomElementLike[] => {
    const results: DomElementLike[] = []
    try {
      results.push(...Array.from(root.querySelectorAll(sel)))
    } catch {
      // Ignore invalid selector on this root
    }
    try {
      const hosts = Array.from(root.querySelectorAll('*'))
      for (const host of hosts) {
        if (host.shadowRoot) {
          results.push(...queryDeep(host.shadowRoot, sel))
        }
      }
    } catch {
      // Ignore shadow traversal issues
    }
    return results
  }

  const findVisible = (selectorList: string): DomElementLike | null => {
    if (!selectorList) return null
    const parts = selectorList
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    for (const sel of parts) {
      const matches = queryDeep(doc, sel)
      const vis = matches.find(isVisible)
      if (vis) return vis
    }
    return null
  }

  const countAttachmentIndicators = (): number => {
    try {
      return queryDeep(
        doc,
        "[data-testid*='attachment'], [data-testid*='file'], [class*='attachment'], [class*='file-chip'], img[src^='blob:'], button[aria-label*='Remove' i]"
      ).length
    } catch {
      return 0
    }
  }

  const hasNameInBody = (): boolean => {
    try {
      return Boolean(doc.body?.innerText?.includes(cfg.fileName))
    } catch {
      return false
    }
  }

  const binStr = g.atob(cfg.base64Data)
  const bytes = new Uint8Array(binStr.length)
  for (let i = 0; i < binStr.length; i += 1) {
    bytes[i] = binStr.charCodeAt(i)
  }
  const file = new g.File([bytes], cfg.fileName, { type: cfg.mimeType, lastModified: Date.now() })
  const dt = new g.DataTransfer()
  dt.items.add(file)

  const inputEl =
    findVisible(cfg.inputSelector) ||
    findVisible(
      "textarea, [contenteditable='true'], [contenteditable=''], [contenteditable='plaintext-only'], [role='textbox']"
    )

  const baselineIndicators = countAttachmentIndicators()
  const hadNameBefore = hasNameInBody()
  const checkConfirmed = (eventHandled: boolean): boolean => {
    if (!hadNameBefore && hasNameInBody()) return true
    if (countAttachmentIndicators() > baselineIndicators) return true
    return eventHandled
  }

  if (inputEl) {
    inputEl.focus?.()
    try {
      const pasteEvt = new g.ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt
      })
      if (pasteEvt.clipboardData !== dt) {
        try {
          Object.defineProperty(pasteEvt, 'clipboardData', { value: dt })
        } catch {
          // Ignore non-configurable property
        }
      }
      const notCanceled = inputEl.dispatchEvent(pasteEvt)
      const pasteHandled = !notCanceled
      await new Promise((r) => setTimeout(r, 250))
      if (checkConfirmed(pasteHandled)) {
        return {
          ok: true,
          method: 'paste',
          confirmed: true,
          fileName: cfg.fileName
        }
      }
    } catch {
      // Fall through to drop / file-input.
    }

    try {
      const dragEnter = new g.DragEvent('dragenter', {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt
      })
      const dragOver = new g.DragEvent('dragover', {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt
      })
      const dropEvt = new g.DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt
      })
      inputEl.dispatchEvent(dragEnter)
      inputEl.dispatchEvent(dragOver)
      const notCanceled = inputEl.dispatchEvent(dropEvt)
      const dropHandled = !notCanceled
      await new Promise((r) => setTimeout(r, 250))
      if (checkConfirmed(dropHandled)) {
        return {
          ok: true,
          method: 'drop',
          confirmed: true,
          fileName: cfg.fileName
        }
      }
    } catch {
      // Fall through to file-input.
    }
  }

  const fileInputs = queryDeep(doc, "input[type='file']") as FileInputLike[]
  for (const fi of fileInputs) {
    try {
      fi.files = dt.files
      fi.dispatchEvent(new Event('input', { bubbles: true }))
      fi.dispatchEvent(new Event('change', { bubbles: true }))
      await new Promise((r) => setTimeout(r, 250))
      return {
        ok: true,
        method: 'file-input',
        confirmed: checkConfirmed(true),
        fileName: cfg.fileName
      }
    } catch {
      // Try next file input if any
    }
  }

  return {
    ok: false,
    method: 'none',
    confirmed: false,
    fileName: cfg.fileName,
    reason: inputEl
      ? 'Site editor did not accept DataTransfer paste/drop and no file input was available.'
      : 'Input element and file input not found for selector: ' + cfg.inputSelector
  }
}

export function buildExtractResponseScript(
  selectors: Pick<SiteAdapterSelectors, 'responseContainer' | 'stopButton'>
): string {
  const cfg = JSON.stringify({
    responseSelector: selectors.responseContainer,
    stopSelector: selectors.stopButton
  })
  return `(${browserExtractResponse.toString()})(${cfg})`
}

/**
 * Builds an async self-contained browser JS script that attaches a file to a web AI
 * conversation via DataTransfer paste/drop simulation with <input type="file"> fallback.
 */
export function buildAttachFileScript(
  selectors: Pick<SiteAdapterSelectors, 'input'>,
  file: { fileName: string; mimeType: string; base64Data: string }
): string {
  const cfg = JSON.stringify({
    inputSelector: selectors.input,
    fileName: file.fileName,
    mimeType: file.mimeType,
    base64Data: file.base64Data
  })
  return `(${browserAttachFile.toString()})(${cfg})`
}

export interface EngineControlValues {
  model?: string
  thinkingEnabled?: boolean
  searchEnabled?: boolean
  thinkingLevel?: string
  temperature?: number
  systemPrompt?: string
}

export interface ApplyEngineControlsResult {
  ok: boolean
  applied: string[]
  skipped: string[]
  current: EngineControlValues
}

function browserReadEngineControls(cfg: {
  controls: SiteAdapterControls
}): EngineControlValues {
  const g = globalThis as unknown as BrowserGlobalLike
  const doc = g.document
  type QueryRoot = { querySelectorAll: (sel: string) => ArrayLike<DomElementLike>; querySelector?: (sel: string) => DomElementLike | null }
  const collectRoots = (): QueryRoot[] => {
    const roots: QueryRoot[] = [doc]
    const seen = new Set<QueryRoot>([doc])
    for (let i = 0; i < roots.length; i += 1) {
      const els = Array.from(roots[i].querySelectorAll('*'))
      for (const el of els) {
        const sr = el.shadowRoot
        if (sr && !seen.has(sr)) {
          seen.add(sr)
          roots.push(sr)
        }
      }
    }
    return roots
  }
  const findFirst = (selectorList: string | undefined): DomElementLike | null => {
    if (!selectorList) return null
    const roots = collectRoots()
    const parts = selectorList.split(',').map((s) => s.trim()).filter(Boolean)
    for (const sel of parts) {
      for (const root of roots) {
        try {
          const el = root.querySelector ? root.querySelector(sel) : Array.from(root.querySelectorAll(sel))[0]
          if (el) return el
        } catch {
          // Ignore invalid selector fragment
        }
      }
    }
    return null
  }

  const sels = cfg.controls.selectors || {}
  const out: EngineControlValues = {}

  const modelEl = findFirst(sels.modelTrigger)
  if (modelEl && modelEl.textContent) {
    out.model = modelEl.textContent.trim().slice(0, 80)
  }

  const findThinkingToggle = (): DomElementLike | null => {
    const direct = findFirst(sels.thinkingToggle)
    if (direct) {
      const r = direct.getBoundingClientRect?.()
      if (!r || (r.width > 0 && r.height > 0)) return direct
    }
    const label = (cfg.controls.thinkingLabel || 'Think').trim().toLowerCase()
    const targets = new Set([label, 'think', 'thinking', 'reason'])
    let fallback: DomElementLike | null = null
    for (const root of collectRoots()) {
      const buttons = Array.from(
        root.querySelectorAll('button, [role="button"], div.ds-toggle-button, [aria-pressed]')
      )
      for (const btn of buttons) {
        if (btn.getAttribute?.('aria-hidden') === 'true') continue
        const r = btn.getBoundingClientRect?.()
        if (r && (r.width <= 0 || r.height <= 0)) continue
        const txt = (btn.innerText || btn.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase()
        if (!targets.has(txt)) continue
        if (btn.getAttribute?.('aria-pressed') !== null && btn.getAttribute?.('aria-pressed') !== undefined) {
          return btn
        }
        if (!fallback) fallback = btn
      }
    }
    return fallback
  }

  const isToggleActive = (el: DomElementLike): boolean => {
    const ariaLabel = (el.getAttribute?.('aria-label') || '').trim().toLowerCase()
    if (/^remove\s+(think|thinking|reason)\b/.test(ariaLabel)) return true
    const pressed = el.getAttribute?.('aria-pressed')
    const checked = el.getAttribute?.('aria-checked')
    const state = el.getAttribute?.('data-state')
    const selected = el.getAttribute?.('data-selected')
    if (pressed === 'true' || checked === 'true' || selected === 'true') return true
    if (state === 'on' || state === 'checked' || state === 'active') return true
    if (pressed === 'false' || checked === 'false' || state === 'off') return false
    const cls = typeof el.className === 'string' ? el.className : ''
    return /\b(text-blue-|bg-blue-|text-brand|is-active|selected|ds-toggle-button--selected)\b/i.test(cls)
  }

  const findSearchToggle = (): DomElementLike | null => {
    const direct = findFirst(sels.searchToggle)
    if (direct) {
      const r = direct.getBoundingClientRect?.()
      if (!r || (r.width > 0 && r.height > 0)) return direct
    }
    const label = (cfg.controls.searchLabel || 'Smart Search').trim().toLowerCase()
    const targets = new Set([label, 'smart search', 'web search', 'search'])
    for (const root of collectRoots()) {
      const buttons = Array.from(
        root.querySelectorAll('button, [role="button"], div.ds-toggle-button, [aria-pressed]')
      )
      for (const btn of buttons) {
        if (btn.getAttribute?.('aria-hidden') === 'true') continue
        const r = btn.getBoundingClientRect?.()
        if (r && (r.width <= 0 || r.height <= 0)) continue
        const txt = (btn.innerText || btn.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase()
        if (targets.has(txt)) return btn
      }
    }
    return null
  }

  if (cfg.controls.thinkingMode === 'toggle') {
    const toggleEl = findThinkingToggle()
    if (toggleEl) {
      out.thinkingEnabled = isToggleActive(toggleEl)
    }
  } else if (cfg.controls.thinkingMode === 'levels') {
    const levelEl = findFirst(sels.thinkingTrigger)
    if (levelEl && levelEl.textContent) {
      out.thinkingLevel = levelEl.textContent.trim().slice(0, 40)
    }
  }

  if (cfg.controls.supportsSearchToggle) {
    const searchEl = findSearchToggle()
    if (searchEl) {
      out.searchEnabled = isToggleActive(searchEl)
    }
  }

  if (cfg.controls.supportsTemperature) {
    const tempEl = findFirst(sels.temperatureInput)
    if (tempEl && typeof tempEl.value === 'string' && tempEl.value !== '') {
      const num = Number(tempEl.value)
      if (Number.isFinite(num)) out.temperature = num
    }
  }

  if (cfg.controls.supportsSystemPrompt) {
    const sysEl = findFirst(sels.systemPromptInput)
    if (sysEl && typeof sysEl.value === 'string') {
      out.systemPrompt = sysEl.value
    }
  }

  return out
}

async function browserApplyEngineControls(cfg: {
  controls: SiteAdapterControls
  values: EngineControlValues
}): Promise<ApplyEngineControlsResult> {
  const g = globalThis as unknown as BrowserGlobalLike
  const doc = g.document
  const applied: string[] = []
  const skipped: string[] = []

  type QueryRoot = { querySelectorAll: (sel: string) => ArrayLike<DomElementLike>; querySelector?: (sel: string) => DomElementLike | null }
  const collectRoots = (): QueryRoot[] => {
    const roots: QueryRoot[] = [doc]
    const seen = new Set<QueryRoot>([doc])
    for (let i = 0; i < roots.length; i += 1) {
      const els = Array.from(roots[i].querySelectorAll('*'))
      for (const el of els) {
        const sr = el.shadowRoot
        if (sr && !seen.has(sr)) {
          seen.add(sr)
          roots.push(sr)
        }
      }
    }
    return roots
  }

  const isVisible = (el: DomElementLike): boolean => {
    try {
      const rect = el.getBoundingClientRect?.()
      if (rect && (rect.width <= 0 || rect.height <= 0)) return false
    } catch {
      // Ignore layout errors in minimal test mocks.
    }
    return true
  }

  const findFirst = (selectorList: string | undefined): DomElementLike | null => {
    if (!selectorList) return null
    const roots = collectRoots()
    const parts = selectorList.split(',').map((s) => s.trim()).filter(Boolean)
    let hiddenFallback: DomElementLike | null = null
    for (const sel of parts) {
      for (const root of roots) {
        try {
          const list = Array.from(root.querySelectorAll(sel))
          if (list.length === 0 && root.querySelector) {
            const single = root.querySelector(sel)
            if (single) list.push(single)
          }
          for (const el of list) {
            if (isVisible(el)) return el
            if (!hiddenFallback) hiddenFallback = el
          }
        } catch {
          // Ignore invalid selector fragment
        }
      }
    }
    return hiddenFallback
  }

  const findAll = (selectorList: string | undefined): DomElementLike[] => {
    if (!selectorList) return []
    const roots = collectRoots()
    const parts = selectorList.split(',').map((s) => s.trim()).filter(Boolean)
    const found: DomElementLike[] = []
    const seen = new Set<DomElementLike>()
    for (const sel of parts) {
      for (const root of roots) {
        try {
          Array.from(root.querySelectorAll(sel)).forEach((el) => {
            if (!seen.has(el)) {
              seen.add(el)
              found.push(el)
            }
          })
        } catch {
          // Ignore invalid selector fragment
        }
      }
    }
    return found
  }

  const pickOptionByText = (selectorList: string | undefined, targetText: string): DomElementLike | null => {
    const needle = targetText.trim().toLowerCase()
    if (!needle) return null
    const items = findAll(selectorList)
    const visibleItems = items.filter(isVisible)
    const ordered = visibleItems.length > 0 ? visibleItems : items
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const boundaryRe = new RegExp(`(?:^|[^a-z0-9.])${escaped}(?:$|[^a-z0-9.])`)
    let firstLineMatch: DomElementLike | null = null
    let boundaryMatch: DomElementLike | null = null
    let partial: DomElementLike | null = null
    for (const item of ordered) {
      const rawText = (item as unknown as { innerText?: string }).innerText || item.textContent || ''
      const text = rawText.replace(/\s+/g, ' ').trim().toLowerCase()
      if (!text) continue
      if (text === needle) return item
      const firstLine = rawText
        .split(/\r?\n/)
        .map((l) => l.replace(/\s+/g, ' ').trim().toLowerCase())
        .find(Boolean) || ''
      if (firstLine === needle && !firstLineMatch) firstLineMatch = item
      if (!boundaryMatch && boundaryRe.test(text)) boundaryMatch = item
      if (!partial && text.includes(needle)) partial = item
    }
    return firstLineMatch ?? boundaryMatch ?? partial
  }

  const triggerHover = (el: DomElementLike): void => {
    try {
      el.focus?.()
    } catch {
      // Ignore.
    }
    const gRec = g as unknown as Record<string, unknown>
    const rect = (el.getBoundingClientRect?.() ?? { width: 10, height: 10 }) as {
      left?: number
      top?: number
      width: number
      height: number
    }
    const clientX = Math.round((rect.left ?? 0) + Math.max(1, rect.width / 2))
    const clientY = Math.round((rect.top ?? 0) + Math.max(1, rect.height / 2))
    const dispatchPtr = (CtorName: string, evType: string, bubbles: boolean) => {
      const Ctor = gRec[CtorName] as
        | (new (type: string, init?: Record<string, unknown>) => Event)
        | undefined
      if (typeof Ctor === 'function') {
        el.dispatchEvent?.(
          new Ctor(evType, { bubbles, cancelable: true, composed: true, clientX, clientY })
        )
      }
    }
    dispatchPtr('PointerEvent', 'pointerover', true)
    dispatchPtr('PointerEvent', 'pointerenter', false)
    dispatchPtr('MouseEvent', 'mouseover', true)
    dispatchPtr('MouseEvent', 'mouseenter', false)
    dispatchPtr('PointerEvent', 'pointermove', true)
    dispatchPtr('MouseEvent', 'mousemove', true)
  }

  const triggerClick = (el: DomElementLike): void => {
    try {
      ;(el as unknown as { scrollIntoView?: (opts?: unknown) => void }).scrollIntoView?.({ block: 'nearest' })
    } catch {
      // Ignore.
    }
    try {
      el.focus?.()
    } catch {
      // Ignore.
    }
    const gRec = g as unknown as Record<string, unknown>
    const dispatchPtr = (CtorName: string, evType: string) => {
      const Ctor = gRec[CtorName] as
        | (new (type: string, init?: Record<string, unknown>) => Event)
        | undefined
      if (typeof Ctor === 'function') {
        el.dispatchEvent?.(
          new Ctor(evType, { bubbles: true, cancelable: true, composed: true })
        )
      }
    }
    dispatchPtr('PointerEvent', 'pointerdown')
    dispatchPtr('MouseEvent', 'mousedown')
    dispatchPtr('PointerEvent', 'pointerup')
    dispatchPtr('MouseEvent', 'mouseup')
    if (typeof el.click === 'function') {
      el.click()
    } else {
      dispatchPtr('MouseEvent', 'click')
    }
  }

  const openAndPickOption = async (
    trigger: DomElementLike,
    optionSelector: string | undefined,
    targetText: string
  ): Promise<DomElementLike | null> => {
    triggerClick(trigger)
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await new Promise((r) => setTimeout(r, 100))
      const opt = pickOptionByText(optionSelector, targetText)
      if (opt) return opt
      if (attempt === 1) {
        const KeyEventCtor = (g as unknown as Record<string, unknown>).KeyboardEvent as
          | (new (type: string, init?: Record<string, unknown>) => Event)
          | undefined
        if (typeof KeyEventCtor === 'function') {
          trigger.dispatchEvent?.(new KeyEventCtor('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
        }
      }
    }
    return null
  }

  const setNativeValue = (el: DomElementLike, val: string): void => {
    try {
      el.focus?.()
    } catch {
      // Ignore.
    }
    const tag = (el.tagName || '').toUpperCase()
    const proto = tag === 'TEXTAREA' ? g.HTMLTextAreaElement.prototype : g.HTMLInputElement.prototype
    const desc = Object.getOwnPropertyDescriptor(proto, 'value')
    if (desc && desc.set) desc.set.call(el, val)
    else el.value = val
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    el.dispatchEvent(new Event('blur', { bubbles: true }))
  }

  const sels = cfg.controls.selectors || {}
  const values = cfg.values || {}

  const findModelTrigger = (): DomElementLike | null => {
    const direct = findFirst(sels.modelTrigger)
    if (direct && isVisible(direct)) return direct
    const knownNames = (cfg.controls.models || [])
      .map((m) => (m.matchText || m.label || '').trim().toLowerCase())
      .filter(Boolean)
    for (const root of collectRoots()) {
      const buttons = Array.from(root.querySelectorAll('button, [role="button"]'))
      for (const btn of buttons) {
        if (!isVisible(btn)) continue
        const txt = ((btn as unknown as { innerText?: string }).innerText || btn.textContent || '')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase()
        if (!txt || txt.length > 60) continue
        if (knownNames.some((n) => txt.includes(n))) return btn
      }
    }
    return direct
  }

  const pickWithSubmenu = async (
    trigger: DomElementLike,
    optionSelector: string | undefined,
    targetText: string,
    submenuLabels: string[]
  ): Promise<DomElementLike | null> => {
    const direct = await openAndPickOption(trigger, optionSelector, targetText)
    if (direct) return direct
    for (const subLabel of submenuLabels) {
      const subItem = pickOptionByText(optionSelector, subLabel)
      if (!subItem) continue
      triggerHover(subItem)
      for (let i = 0; i < 4; i += 1) {
        await new Promise((r) => setTimeout(r, 120))
        const found = pickOptionByText(optionSelector, targetText)
        if (found) return found
      }
      triggerClick(subItem)
      for (let i = 0; i < 4; i += 1) {
        await new Promise((r) => setTimeout(r, 120))
        const found = pickOptionByText(optionSelector, targetText)
        if (found) return found
      }
    }
    return null
  }

  if (values.model) {
    const preset = (cfg.controls.models || []).find(
      (m) => m.id === values.model || m.label === values.model
    )
    const matchText = preset?.matchText || preset?.label || values.model
    const trigger = findModelTrigger()
    if (trigger) {
      const opt = await pickWithSubmenu(trigger, sels.modelOption, matchText, ['More models'])
      if (opt) {
        triggerClick(opt)
        applied.push(`model:${matchText}`)
        await new Promise((r) => setTimeout(r, 320))
      } else {
        skipped.push(`model-option-not-found:${matchText}`)
      }
    } else {
      skipped.push('model-trigger-not-found')
    }
  }

  const findThinkingToggle = (): DomElementLike | null => {
    const direct = findFirst(sels.thinkingToggle)
    if (direct) {
      const r = direct.getBoundingClientRect?.()
      if (!r || (r.width > 0 && r.height > 0)) return direct
    }
    const label = (cfg.controls.thinkingLabel || 'Think').trim().toLowerCase()
    const targets = new Set([label, 'think', 'thinking', 'reason'])
    let fallback: DomElementLike | null = null
    for (const root of collectRoots()) {
      const buttons = Array.from(
        root.querySelectorAll('button, [role="button"], div.ds-toggle-button, [aria-pressed]')
      )
      for (const btn of buttons) {
        if (btn.getAttribute?.('aria-hidden') === 'true') continue
        const r = btn.getBoundingClientRect?.()
        if (r && (r.width <= 0 || r.height <= 0)) continue
        const txt = (btn.innerText || btn.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase()
        if (!targets.has(txt)) continue
        if (btn.getAttribute?.('aria-pressed') !== null && btn.getAttribute?.('aria-pressed') !== undefined) {
          return btn
        }
        if (!fallback) fallback = btn
      }
    }
    return fallback
  }

  const isToggleActive = (el: DomElementLike): boolean => {
    const ariaLabel = (el.getAttribute?.('aria-label') || '').trim().toLowerCase()
    if (/^remove\s+(think|thinking|reason)\b/.test(ariaLabel)) return true
    const pressed = el.getAttribute?.('aria-pressed')
    const checked = el.getAttribute?.('aria-checked')
    const state = el.getAttribute?.('data-state')
    const selected = el.getAttribute?.('data-selected')
    if (pressed === 'true' || checked === 'true' || selected === 'true') return true
    if (state === 'on' || state === 'checked' || state === 'active') return true
    if (pressed === 'false' || checked === 'false' || state === 'off') return false
    const cls = typeof el.className === 'string' ? el.className : ''
    return /\b(text-blue-|bg-blue-|text-brand|is-active|selected|ds-toggle-button--selected)\b/i.test(cls)
  }

  if (cfg.controls.thinkingMode === 'toggle' && typeof values.thinkingEnabled === 'boolean') {
    const toggleEl = findThinkingToggle()
    if (toggleEl) {
      const isActive = isToggleActive(toggleEl)
      if (isActive !== values.thinkingEnabled) {
        triggerClick(toggleEl)
        applied.push(`thinking:${values.thinkingEnabled ? 'on' : 'off'}`)
      }
    } else if (sels.thinkingMenuTrigger) {
      const menuBtn = findFirst(sels.thinkingMenuTrigger)
      if (menuBtn) {
        triggerClick(menuBtn)
        const label = (cfg.controls.thinkingLabel || 'Think').trim().toLowerCase()
        const menuItemSel =
          "[role='menuitem'], [role='menuitemcheckbox'], [role='menuitemradio'], [role='option'], [role='listitem'], [data-radix-popper-content-wrapper] button, [data-radix-popper-content-wrapper] [role], [role='dialog'] button, [role='listbox'] button, button, [role='button'], div[tabindex], li"
        const matchesThinkingItem = (raw: string): boolean => {
          if (!raw || raw.length > 80) return false
          if (raw === label || raw === 'think' || raw === 'thinking' || raw === 'reason') return true
          return (
            raw.startsWith('thinking ') ||
            raw.startsWith('think ') ||
            raw.startsWith('reason ') ||
            raw.startsWith(label + ' ')
          )
        }
        let foundItem: DomElementLike | null = null
        for (let attempt = 0; attempt < 8; attempt += 1) {
          await new Promise((r) => setTimeout(r, 120))
          const candidates = findAll(menuItemSel).filter(isVisible)
          // Prefer leaf-most / shortest matching interactive element (avoids clicking the whole popover container).
          let best: DomElementLike | null = null
          let bestLen = Infinity
          for (const el of candidates) {
            if (el === menuBtn) continue
            const raw = ((el as unknown as { innerText?: string }).innerText || el.textContent || '')
              .replace(/\s+/g, ' ')
              .trim()
              .toLowerCase()
            if (!matchesThinkingItem(raw)) continue
            if (raw.length < bestLen) {
              best = el
              bestLen = raw.length
            }
          }
          if (best) {
            foundItem = best
            break
          }
        }
        if (foundItem) {
          const isActive = isToggleActive(foundItem)
          if (isActive !== values.thinkingEnabled) {
            triggerClick(foundItem)
            applied.push(`thinking:${values.thinkingEnabled ? 'on' : 'off'}:menu`)
            await new Promise((r) => setTimeout(r, 120))
          } else {
            applied.push(`thinking:${values.thinkingEnabled ? 'on' : 'off'}:unchanged`)
          }
        } else {
          skipped.push('thinking-menu-item-not-found')
        }
        // Dismiss popover cleanly if still open.
        const KeyEventCtor = (g as unknown as Record<string, unknown>).KeyboardEvent as
          | (new (type: string, init?: Record<string, unknown>) => Event)
          | undefined
        if (typeof KeyEventCtor === 'function') {
          doc.body?.dispatchEvent?.(
            new KeyEventCtor('keydown', { key: 'Escape', code: 'Escape', bubbles: true })
          )
        }
      } else {
        skipped.push('thinking-menu-trigger-not-found')
      }
    } else {
      skipped.push('thinking-toggle-not-found')
    }
  } else if (cfg.controls.thinkingMode === 'levels' && values.thinkingLevel) {
    const directTrigger = findFirst(sels.thinkingTrigger)
    if (directTrigger) {
      const opt = await openAndPickOption(directTrigger, sels.thinkingOption, values.thinkingLevel)
      if (opt) {
        triggerClick(opt)
        applied.push(`thinkingLevel:${values.thinkingLevel}`)
        await new Promise((r) => setTimeout(r, 120))
      } else {
        skipped.push(`thinking-option-not-found:${values.thinkingLevel}`)
      }
    } else {
      const modelTrigger = findModelTrigger()
      if (modelTrigger) {
        const effortLabel = cfg.controls.thinkingLabel || 'Effort'
        const opt = await pickWithSubmenu(
          modelTrigger,
          sels.thinkingOption || sels.modelOption,
          values.thinkingLevel,
          [effortLabel, 'Effort', 'Thinking']
        )
        if (opt) {
          triggerClick(opt)
          applied.push(`thinkingLevel:${values.thinkingLevel}`)
          await new Promise((r) => setTimeout(r, 120))
        } else {
          skipped.push(`thinking-option-not-found:${values.thinkingLevel}`)
        }
      } else {
        skipped.push('thinking-trigger-not-found')
      }
    }
  }

  const findSearchToggle = (): DomElementLike | null => {
    const direct = findFirst(sels.searchToggle)
    if (direct) {
      const r = direct.getBoundingClientRect?.()
      if (!r || (r.width > 0 && r.height > 0)) return direct
    }
    const label = (cfg.controls.searchLabel || 'Smart Search').trim().toLowerCase()
    const targets = new Set([label, 'smart search', 'web search', 'search'])
    for (const root of collectRoots()) {
      const buttons = Array.from(
        root.querySelectorAll('button, [role="button"], div.ds-toggle-button, [aria-pressed]')
      )
      for (const btn of buttons) {
        if (btn.getAttribute?.('aria-hidden') === 'true') continue
        const r = btn.getBoundingClientRect?.()
        if (r && (r.width <= 0 || r.height <= 0)) continue
        const txt = (btn.innerText || btn.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase()
        if (targets.has(txt)) return btn
      }
    }
    return null
  }

  if (cfg.controls.supportsSearchToggle && typeof values.searchEnabled === 'boolean') {
    const searchEl = findSearchToggle()
    if (searchEl) {
      const isActive = isToggleActive(searchEl)
      if (isActive !== values.searchEnabled) {
        triggerClick(searchEl)
        applied.push(`search:${values.searchEnabled ? 'on' : 'off'}`)
      }
    } else {
      skipped.push('search-toggle-not-found')
    }
  }

  if (cfg.controls.supportsTemperature && typeof values.temperature === 'number' && Number.isFinite(values.temperature)) {
    const tempEl = findFirst(sels.temperatureInput)
    if (tempEl) {
      const min = cfg.controls.temperatureMin ?? 0
      const max = cfg.controls.temperatureMax ?? 2
      const clamped = Math.max(min, Math.min(max, values.temperature))
      setNativeValue(tempEl, String(clamped))
      applied.push(`temperature:${clamped}`)
    } else {
      skipped.push('temperature-input-not-found')
    }
  }

  if (cfg.controls.supportsSystemPrompt && typeof values.systemPrompt === 'string') {
    const sysEl = findFirst(sels.systemPromptInput)
    if (sysEl) {
      setNativeValue(sysEl, values.systemPrompt)
      applied.push('systemPrompt')
    } else {
      skipped.push('system-prompt-not-found')
    }
  }

  const current: EngineControlValues = {}
  const modelAfter = findFirst(sels.modelTrigger)
  if (modelAfter && modelAfter.textContent) current.model = modelAfter.textContent.trim().slice(0, 80)
  if (cfg.controls.thinkingMode === 'toggle') {
    const t = findThinkingToggle()
    if (t) {
      current.thinkingEnabled = isToggleActive(t)
    }
  } else if (cfg.controls.thinkingMode === 'levels') {
    const l = findFirst(sels.thinkingTrigger)
    if (l && l.textContent) current.thinkingLevel = l.textContent.trim().slice(0, 40)
  }
  if (cfg.controls.supportsSearchToggle) {
    const sEl = findSearchToggle()
    if (sEl) {
      current.searchEnabled = isToggleActive(sEl)
    }
  }
  if (cfg.controls.supportsTemperature) {
    const t = findFirst(sels.temperatureInput)
    if (t && typeof t.value === 'string' && t.value !== '') {
      const n = Number(t.value)
      if (Number.isFinite(n)) current.temperature = n
    }
  }
  if (cfg.controls.supportsSystemPrompt) {
    const s = findFirst(sels.systemPromptInput)
    if (s && typeof s.value === 'string') current.systemPrompt = s.value
  }

  return {
    ok: applied.length > 0 || skipped.length === 0,
    applied,
    skipped,
    current
  }
}

export function buildReadEngineControlsScript(controls: SiteAdapterControls): string {
  return `(${browserReadEngineControls.toString()})(${JSON.stringify({ controls })})`
}

export function buildApplyEngineControlsScript(
  controls: SiteAdapterControls,
  values: EngineControlValues
): string {
  return `(${browserApplyEngineControls.toString()})(${JSON.stringify({ controls, values })})`
}

export interface ScrapedAiStudioLiveControls {
  currentModelId?: string
  currentModelLabel?: string
  currentThinkingLevel?: string
  thinkingLevels?: string[]
  models?: Array<{ id: string; label: string; matchText: string }>
  hasTemperature?: boolean
}

async function browserScrapeAiStudioLiveControls(cfg: {
  includeModels: boolean
  modelTrigger: string
  thinkingTrigger: string
  thinkingOption: string
  temperatureInput: string
}): Promise<ScrapedAiStudioLiveControls> {
  const g = globalThis as unknown as BrowserGlobalLike
  const doc = g.document
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

  const queryFirst = (selectorList: string): DomElementLike | null => {
    const parts = selectorList.split(',').map((s) => s.trim()).filter(Boolean)
    for (const sel of parts) {
      try {
        const list = Array.from(doc.querySelectorAll(sel))
        if (list.length > 0) return list[0]
      } catch {
        // Ignore invalid selector fragment.
      }
    }
    return null
  }

  const closeOverlays = () => {
    try {
      const closeBtn = Array.from(doc.querySelectorAll('.cdk-overlay-pane button')).find((b) => {
        const aria = (b.getAttribute?.('aria-label') || '').toLowerCase()
        const txt = (b.textContent || '').trim().toLowerCase()
        return aria.includes('close panel') || txt === 'close'
      })
      if (closeBtn) closeBtn.click?.()
    } catch {
      // Ignore.
    }
    try {
      const KeyEventCtor = (g as unknown as Record<string, unknown>).KeyboardEvent as
        | (new (type: string, init?: Record<string, unknown>) => Event)
        | undefined
      if (typeof KeyEventCtor === 'function') {
        ;(doc as unknown as { dispatchEvent?: (e: Event) => boolean }).dispatchEvent?.(
          new KeyEventCtor('keydown', { key: 'Escape', bubbles: true })
        )
      }
    } catch {
      // Ignore.
    }
  }

  const parseModelCardLines = (raw: string): { id: string; label: string } | null => {
    const ignore = new Set([
      'spark',
      'info',
      'new',
      'paid',
      'free',
      'preview',
      'deprecated',
      'experimental',
      'chevron_right',
      'star',
      'content_copy',
      'close'
    ])
    const lines = raw
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !ignore.has(l.toLowerCase()))
    const idLine = lines.find((l) => /^[a-z][a-z0-9]*(?:[-._][a-z0-9]+)+$/i.test(l) && l.includes('-'))
    if (!idLine) return null
    const labelLine = lines.find((l) => l !== idLine && !l.endsWith('.') && l.length <= 60) || idLine
    return { id: idLine, label: labelLine }
  }

  const out: ScrapedAiStudioLiveControls = {}

  // 1) Read current active model from ms-model-selector
  const modelCard = queryFirst('ms-model-selector')
  if (modelCard && typeof modelCard.textContent === 'string') {
    const parsed = parseModelCardLines((modelCard as unknown as { innerText?: string }).innerText || modelCard.textContent)
    if (parsed) {
      out.currentModelId = parsed.id
      out.currentModelLabel = parsed.label
    }
  }

  // 2) Read current active thinking level & temperature presence
  const thinkDisplay = queryFirst('ms-thinking-level, mat-select[aria-label*="Thinking" i]')
  if (thinkDisplay) {
    const rawThink = ((thinkDisplay as unknown as { innerText?: string }).innerText || thinkDisplay.textContent || '').trim()
    if (rawThink) out.currentThinkingLevel = rawThink.split('\n')[0].trim().slice(0, 40)
  }
  out.hasTemperature = Boolean(queryFirst(cfg.temperatureInput))

  // 3) Open thinking dropdown & capture available levels for the active model
  const thinkBtn = queryFirst(cfg.thinkingTrigger)
  if (thinkBtn) {
    thinkBtn.click?.()
    for (let i = 0; i < 6; i += 1) {
      await sleep(80)
      const opts = Array.from(doc.querySelectorAll(cfg.thinkingOption))
        .map((el) => ((el as unknown as { innerText?: string }).innerText || el.textContent || '').trim())
        .filter(Boolean)
      if (opts.length > 0) {
        out.thinkingLevels = Array.from(new Set(opts))
        break
      }
    }
    try {
      ;(doc.body as unknown as { click?: () => void })?.click?.()
    } catch {
      // Ignore.
    }
    closeOverlays()
    await sleep(120)
  }

  // 4) Optionally open model selector panel & scrape Starred models
  if (cfg.includeModels) {
    const modelBtn = queryFirst(cfg.modelTrigger)
    if (modelBtn) {
      modelBtn.click?.()
      let panelReady = false
      for (let i = 0; i < 8; i += 1) {
        await sleep(80)
        if (doc.querySelectorAll('.cdk-overlay-pane button').length > 0) {
          panelReady = true
          break
        }
      }
      if (panelReady) {
        const starredTab = Array.from(doc.querySelectorAll('.cdk-overlay-pane button')).find(
          (b) => ((b as unknown as { innerText?: string }).innerText || b.textContent || '').trim().toLowerCase() === 'starred'
        )
        if (starredTab) {
          starredTab.click?.()
          await sleep(180)
        }
        const buttons = Array.from(doc.querySelectorAll('.cdk-overlay-pane button'))
        const collected: Array<{ id: string; label: string; matchText: string }> = []
        const seen = new Set<string>()
        for (const btn of buttons) {
          const raw = (btn as unknown as { innerText?: string }).innerText || btn.textContent || ''
          if (!raw || raw.length < 10) continue
          const parsed = parseModelCardLines(raw)
          if (!parsed || seen.has(parsed.id)) continue
          seen.add(parsed.id)
          collected.push({ id: parsed.id, label: parsed.label, matchText: parsed.id })
        }
        if (collected.length > 0) {
          out.models = collected
        }
      }
      closeOverlays()
      await sleep(80)
    }
  }

  return out
}

export function buildScrapeAiStudioLiveControlsScript(options?: {
  controls?: SiteAdapterControls
  includeModels?: boolean
}): string {
  const sels = options?.controls?.selectors || {}
  return `(${browserScrapeAiStudioLiveControls.toString()})(${JSON.stringify({
    includeModels: options?.includeModels !== false,
    modelTrigger:
      sels.modelTrigger ||
      "ms-model-selector button, ms-model-selector [role='button'], ms-model-selector .model-selector-card, button[aria-label*='Model' i]",
    thinkingTrigger:
      sels.thinkingTrigger ||
      "ms-thinking-level mat-select, ms-thinking-level button, ms-thinking-budget mat-select, mat-select[aria-label*='Thinking' i], button[aria-label*='Thinking' i]",
    thinkingOption:
      sels.thinkingOption ||
      ".cdk-overlay-pane mat-option, .cdk-overlay-pane [role='option'], [role='option'], mat-option, [role='menuitem']",
    temperatureInput:
      sels.temperatureInput ||
      "ms-slider input[type='number'], input[aria-label*='Temperature' i], input[type='number'][max='2']"
  })})`
}
