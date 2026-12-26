import type { SiteAdapterSelectors } from './adapter-loader'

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

interface BrowserGlobalLike {
  location?: { href?: string }
  document: {
    body: DomElementLike | null
    querySelectorAll: (sel: string) => ArrayLike<DomElementLike>
    createRange: () => { selectNodeContents: (el: DomElementLike) => void }
    execCommand: (cmd: string, showUi: boolean, value: string) => boolean
  }
  getSelection: () => { removeAllRanges: () => void; addRange: (r: unknown) => void } | null
  HTMLTextAreaElement: new () => DomElementLike
  HTMLInputElement: new () => DomElementLike
  InputEvent: new (type: string, init?: { bubbles?: boolean; data?: string; inputType?: string }) => Event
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

  const isVisible = (el: DomElementLike | null): boolean => {
    if (!el) return false
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0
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
  const pageText = container?.innerText ?? ''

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
export function buildExtractResponseScript(
  selectors: Pick<SiteAdapterSelectors, 'responseContainer' | 'stopButton'>
): string {
  const cfg = JSON.stringify({
    responseSelector: selectors.responseContainer,
    stopSelector: selectors.stopButton
  })
  return `(${browserExtractResponse.toString()})(${cfg})`
}
