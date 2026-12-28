import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  Copy,
  FileCode2,
  FilePlus2,
  GitPullRequest,
  Plus,
  RotateCcw,
  Trash2,
  X
} from 'lucide-react'
import type { WorkspaceFileResult } from '@shared/ipc'
import type { ThemeId } from '../themes'
import type { EditorContextMenuPayload } from './MonacoCodeEditor'

const MonacoCodeEditor = lazy(() => import('./MonacoCodeEditor'))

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
  busy?: boolean
  themeId?: ThemeId
  onAddLineRange: (relPath: string, range: NumericLineRange) => void
  onAddFullFile: (relPath: string) => void
  onRemoveFromContext: (relPath: string) => void
  onStageEdit?: (relPath: string, proposedContent: string) => Promise<unknown>
  onSaveWithCheckpoint?: (relPath: string, proposedContent: string) => Promise<boolean>
  onClose: () => void
}

export default function FilePreviewPane({
  file,
  activeRangeSpec,
  isInContext,
  scrollToLine,
  busy = false,
  themeId = 'midnight-cobalt',
  onAddLineRange,
  onAddFullFile,
  onRemoveFromContext,
  onStageEdit,
  onSaveWithCheckpoint,
  onClose
}: FilePreviewPaneProps) {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [menu, setMenu] = useState<ContextMenuState | null>(null)
  const [draftContent, setDraftContent] = useState<string>(file.content)

  useEffect(() => {
    setDraftContent(file.content)
    setMenu(null)
  }, [file.relPath, file.content])

  const isDirty = !file.sensitive && draftContent !== file.content
  const lineCount = useMemo(() => draftContent.split(/\r?\n/).length, [draftContent])
  const tokenEstimate = useMemo(
    () => Math.max(1, Math.ceil(draftContent.length / 4)),
    [draftContent]
  )
  const parsedRanges = useMemo(
    () => (activeRangeSpec ? parseRangeTokens(activeRangeSpec) : []),
    [activeRangeSpec]
  )
  const isFullFileInContext = isInContext && !activeRangeSpec?.trim()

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

  const handleContextMenuRequest = useCallback((payload: EditorContextMenuPayload) => {
    const menuWidth = 252
    const menuHeight = payload.selectedRange ? 148 : 88
    const clampedX = Math.max(8, Math.min(payload.x, window.innerWidth - menuWidth))
    const clampedY = Math.max(8, Math.min(payload.y, window.innerHeight - menuHeight))
    setMenu({
      x: clampedX,
      y: clampedY,
      selectedRange: payload.selectedRange,
      selectedText: payload.selectedText
    })
  }, [])

  const handleStage = useCallback(() => {
    if (!isDirty || file.sensitive || busy || !onStageEdit) return
    void onStageEdit(file.relPath, draftContent)
  }, [busy, draftContent, file.relPath, file.sensitive, isDirty, onStageEdit])

  const handleSave = useCallback(() => {
    if (!isDirty || file.sensitive || busy || !onSaveWithCheckpoint) return
    void onSaveWithCheckpoint(file.relPath, draftContent)
  }, [busy, draftContent, file.relPath, file.sensitive, isDirty, onSaveWithCheckpoint])

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Header */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-forge-border bg-forge-panel/60 px-3 text-[11px]">
        <div className="flex min-w-0 items-center gap-2">
          <FileCode2 className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
          <span className="truncate font-mono text-slate-200">{file.relPath}</span>
          <span className="rounded bg-forge-elevated px-1.5 py-0.5 font-mono text-[9px] text-slate-400">
            {file.eol.toUpperCase()}
          </span>
          <span className="hidden font-mono text-[10px] text-slate-500 sm:inline">
            ~{tokenEstimate} tok · {lineCount} lines
          </span>
          {file.sensitive ? (
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-medium text-amber-300">
              Sensitive · Read-Only
            </span>
          ) : isDirty ? (
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200 ring-1 ring-amber-400/30">
              Modified
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {!file.sensitive && isDirty && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => setDraftContent(file.content)}
                className="flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-2 py-0.5 text-[10px] text-slate-300 hover:border-slate-500 hover:text-white disabled:opacity-40"
                title="Discard unsaved editor changes"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Revert</span>
              </button>
              {onStageEdit && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleStage}
                  className="flex items-center gap-1 rounded bg-indigo-500/20 px-2 py-0.5 text-[10px] font-medium text-indigo-200 ring-1 ring-indigo-400/30 hover:bg-indigo-500/30 disabled:opacity-40"
                  title="Queue changes into Staging Diff (Ctrl/Cmd+S)"
                >
                  <GitPullRequest className="h-3 w-3" />
                  <span>Stage Edit</span>
                </button>
              )}
              {onSaveWithCheckpoint && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSave}
                  className="flex items-center gap-1 rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-medium text-emerald-200 ring-1 ring-emerald-400/30 hover:bg-emerald-500/30 disabled:opacity-40"
                  title="Apply via Staging Queue with Checkpoint snapshot"
                >
                  <Check className="h-3 w-3" />
                  <span>Save + Checkpoint</span>
                </button>
              )}
            </>
          )}
          {!file.sensitive && !isDirty && (
            <span className="hidden text-[10px] text-slate-500 lg:inline">
              Right-click selection &rarr; Add to AI Context · Ctrl+S stages edits
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-forge-elevated hover:text-slate-100"
            title="Close editor"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Lazy-Loaded Offline Monaco Code Editor */}
      <Suspense
        fallback={
          <div className="flex flex-1 items-center justify-center bg-[#0b0e14] text-xs text-slate-400">
            Loading Monaco Code Editor...
          </div>
        }
      >
        <MonacoCodeEditor
          relPath={file.relPath}
          value={draftContent}
          readOnly={file.sensitive}
          themeId={themeId}
          highlightedRanges={parsedRanges}
          highlightAll={isFullFileInContext}
          scrollToLine={scrollToLine}
          onChange={setDraftContent}
          onSaveShortcut={handleStage}
          onContextMenuRequest={handleContextMenuRequest}
          onUserInteract={() => menu && setMenu(null)}
        />
      </Suspense>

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
