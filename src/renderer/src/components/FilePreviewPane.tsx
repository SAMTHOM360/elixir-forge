import { useEffect, useMemo, useRef, useState } from 'react'
import { Copy, FileCode2, FilePlus2, Plus, Trash2, X } from 'lucide-react'
import type { WorkspaceFileResult } from '@shared/ipc'

export interface NumericLineRange {
  start: number
  end: number
}

/** Parses a comma-separated line-range spec (e.g. "43-50, 90, 120-140") into sorted merged ranges. */
export function parseRangeTokens(spec: string): NumericLineRange[] {
  const raw: NumericLineRange[] = []
  for (const part of spec.split(',')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const match = trimmed.match(/^(\d+)(?:\s*-\s*(\d+))?$/)
    if (!match) continue
    const a = Number.parseInt(match[1], 10)
    const b = match[2] ? Number.parseInt(match[2], 10) : a
    if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) continue
    raw.push({ start: Math.min(a, b), end: Math.max(a, b) })
  }
  if (raw.length === 0) return []
  raw.sort((x, y) => x.start - y.start || x.end - y.end)
  const merged: NumericLineRange[] = [{ ...raw[0] }]
  for (let i = 1; i < raw.length; i += 1) {
    const prev = merged[merged.length - 1]
    const curr = raw[i]
    if (curr.start <= prev.end + 1) {
      prev.end = Math.max(prev.end, curr.end)
    } else {
      merged.push({ ...curr })
    }
  }
  return merged
}

export function formatRangeToken(r: NumericLineRange): string {
  return r.start === r.end ? String(r.start) : `${r.start}-${r.end}`
}

export function mergeLineRange(existingSpec: string | undefined, add: NumericLineRange): string {
  const existing = existingSpec ? parseRangeTokens(existingSpec) : []
  const next = [...existing, add]
  const combined = next.map(formatRangeToken).join(', ')
  return parseRangeTokens(combined).map(formatRangeToken).join(', ')
}

export function removeLineRangeToken(existingSpec: string, tokenToRemove: string): string {
  const removeList = parseRangeTokens(tokenToRemove)
  if (removeList.length === 0) return existingSpec
  const target = removeList[0]
  const kept = parseRangeTokens(existingSpec).filter(
    (r) => !(r.start === target.start && r.end === target.end)
  )
  return kept.map(formatRangeToken).join(', ')
}

function isLineSelected(lineNum: number, ranges: NumericLineRange[]): boolean {
  return ranges.some((r) => lineNum >= r.start && lineNum <= r.end)
}

function findLineElement(node: Node | null, container: HTMLElement): HTMLElement | null {
  let cur: Node | null = node
  while (cur && cur !== container) {
    if (cur instanceof HTMLElement && cur.dataset.line) {
      return cur
    }
    cur = cur.parentNode
  }
  return null
}

function getSelectionLineRange(container: HTMLElement): {
  range: NumericLineRange
  text: string
} | null {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null
  const text = sel.toString()
  if (!text.trim()) return null

  const domRange = sel.getRangeAt(0)
  if (!container.contains(domRange.commonAncestorContainer)) return null

  const startEl = findLineElement(domRange.startContainer, container)
  const endEl = findLineElement(domRange.endContainer, container)
  if (!startEl || !endEl) return null

  const startLine = Number.parseInt(startEl.dataset.line ?? '', 10)
  let endLine = Number.parseInt(endEl.dataset.line ?? '', 10)
  if (!Number.isFinite(startLine) || !Number.isFinite(endLine)) return null

  // Chromium triple-click often puts the range end at offset 0 of the next line.
  if (endLine > startLine && domRange.endOffset === 0) {
    endLine -= 1
  }

  const start = Math.min(startLine, endLine)
  const end = Math.max(startLine, endLine)
  return { range: { start, end }, text }
}

interface ContextMenuState {
  x: number
  y: number
  selectedRange: NumericLineRange | null
  selectedText: string
}

interface FilePreviewPaneProps {
  file: WorkspaceFileResult
  activeRangeSpec: string | undefined
  isInContext: boolean
  scrollToLine: { line: number; nonce: number } | null
  onAddLineRange: (relPath: string, range: NumericLineRange) => void
  onAddFullFile: (relPath: string) => void
  onRemoveFromContext: (relPath: string) => void
  onClose: () => void
}

export default function FilePreviewPane({
  file,
  activeRangeSpec,
  isInContext,
  scrollToLine,
  onAddLineRange,
  onAddFullFile,
  onRemoveFromContext,
  onClose
}: FilePreviewPaneProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [menu, setMenu] = useState<ContextMenuState | null>(null)

  const lines = useMemo(() => file.content.split(/\r?\n/), [file.content])
  const parsedRanges = useMemo(
    () => (activeRangeSpec ? parseRangeTokens(activeRangeSpec) : []),
    [activeRangeSpec]
  )
  const isFullFileInContext = isInContext && !activeRangeSpec?.trim()

  useEffect(() => {
    setMenu(null)
  }, [file.relPath])

  useEffect(() => {
    if (!scrollToLine || !scrollRef.current) return
    const row = scrollRef.current.querySelector<HTMLElement>(`[data-line="${scrollToLine.line}"]`)
    row?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [scrollToLine, file.relPath])

  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    const onMouseDown = (e: MouseEvent) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return
      close()
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
    }
  }, [menu])

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault()
    const container = scrollRef.current
    const hit = container ? getSelectionLineRange(container) : null
    const menuWidth = 252
    const menuHeight = hit ? 148 : 88
    const clampedX = Math.max(8, Math.min(e.clientX, window.innerWidth - menuWidth))
    const clampedY = Math.max(8, Math.min(e.clientY, window.innerHeight - menuHeight))
    setMenu({
      x: clampedX,
      y: clampedY,
      selectedRange: hit?.range ?? null,
      selectedText: hit?.text ?? ''
    })
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Header */}
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-forge-border bg-forge-panel/40 px-3 text-[11px]">
        <div className="flex min-w-0 items-center gap-2">
          <FileCode2 className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
          <span className="truncate font-mono text-slate-200">{file.relPath}</span>
          <span className="rounded bg-forge-elevated px-1.5 py-0.5 font-mono text-[9px] text-slate-400">
            {file.eol.toUpperCase()}
          </span>
          <span className="font-mono text-[10px] text-slate-500">
            ~{file.tokenEstimate} tok · {lines.length} lines
          </span>
          {file.sensitive && (
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] text-amber-300">
              Sensitive
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {!file.sensitive && (
            <span className="hidden text-[10px] text-slate-500 lg:inline">
              Highlight code &rarr; Right-click &rarr; Add to AI Context
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-forge-elevated hover:text-slate-100"
            title="Close preview"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Code Body */}
      <div
        ref={scrollRef}
        onContextMenu={handleContextMenu}
        onScroll={() => menu && setMenu(null)}
        className="min-h-0 flex-1 select-text overflow-auto p-3 font-mono text-[11px] leading-5 text-slate-300"
      >
        {lines.map((lineText, idx) => {
          const lineNum = idx + 1
          const highlighted = isFullFileInContext || isLineSelected(lineNum, parsedRanges)
          return (
            <div
              key={lineNum}
              data-line={lineNum}
              className={`flex border-l-2 transition-colors ${
                highlighted
                  ? 'border-indigo-400/80 bg-indigo-500/10'
                  : 'border-transparent hover:bg-forge-elevated/40'
              }`}
            >
              <span className="w-12 shrink-0 select-none pr-3 text-right text-slate-600">
                {lineNum}
              </span>
              <pre className="min-w-0 flex-1 whitespace-pre-wrap break-all">{lineText || ' '}</pre>
            </div>
          )
        })}
      </div>

      {/* Custom Right-Click Context Menu */}
      {menu && (
        <div
          ref={menuRef}
          style={{ left: menu.x, top: menu.y }}
          className="fixed z-50 w-60 overflow-hidden rounded-lg border border-forge-border bg-forge-panel py-1 shadow-2xl shadow-black/60"
        >
          {menu.selectedRange && !file.sensitive && (
            <button
              type="button"
              onClick={() => {
                onAddLineRange(file.relPath, menu.selectedRange!)
                setMenu(null)
              }}
              className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[11px] font-medium text-indigo-200 transition hover:bg-indigo-500/25"
            >
              <span className="flex items-center gap-2">
                <Plus className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
                <span>Add Selection to AI Context</span>
              </span>
              <span className="shrink-0 rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[9px] text-indigo-200">
                L{formatRangeToken(menu.selectedRange)}
              </span>
            </button>
          )}

          {menu.selectedText && (
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(menu.selectedText)
                setMenu(null)
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11px] text-slate-200 transition hover:bg-forge-elevated"
            >
              <Copy className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span>Copy Selection</span>
            </button>
          )}

          {!file.sensitive && (
            <button
              type="button"
              onClick={() => {
                onAddFullFile(file.relPath)
                setMenu(null)
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11px] text-slate-200 transition hover:bg-forge-elevated"
            >
              <FilePlus2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span>Add Full File to AI Context</span>
            </button>
          )}

          {isInContext && (
            <>
              <div className="my-1 border-t border-forge-border" />
              <button
                type="button"
                onClick={() => {
                  onRemoveFromContext(file.relPath)
                  setMenu(null)
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11px] text-rose-300 transition hover:bg-rose-500/15"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                <span>Remove File from Context</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
