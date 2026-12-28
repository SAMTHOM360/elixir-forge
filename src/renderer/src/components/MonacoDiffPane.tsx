import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, Columns2, GitCompareArrows, Rows3, X } from 'lucide-react'
import type * as Monaco from 'monaco-editor'
import type { PendingEditDto } from '@shared/ipc'
import type { ThemeId } from '../themes'
import { detectMonacoLanguage, ensureMonacoSetup, getMonacoThemeName } from './monaco-setup'

interface MonacoDiffPaneProps {
  edit: PendingEditDto
  busy: boolean
  themeId?: ThemeId
  onAccept: (id: string) => void
  onReject: (id: string) => void
  onClose: () => void
}

export default function MonacoDiffPane({
  edit,
  busy,
  themeId = 'midnight-cobalt',
  onAccept,
  onReject,
  onClose
}: MonacoDiffPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const editorRef = useRef<Monaco.editor.IStandaloneDiffEditor | null>(null)
  const modelsRef = useRef<{
    original: Monaco.editor.ITextModel
    modified: Monaco.editor.ITextModel
  } | null>(null)
  const [sideBySide, setSideBySide] = useState<boolean>(true)

  // Create & dispose the Monaco DiffEditor once per mount.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const monaco = ensureMonacoSetup()
    const diffEditor = monaco.editor.createDiffEditor(container, {
      theme: getMonacoThemeName(themeId),
      readOnly: true,
      originalEditable: false,
      renderSideBySide: true,
      useInlineViewWhenSpaceIsLimited: false,
      automaticLayout: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      fontSize: 12,
      lineHeight: 20,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      renderOverviewRuler: true,
      ignoreTrimWhitespace: false,
      diffWordWrap: 'off'
    })
    editorRef.current = diffEditor

    return () => {
      editorRef.current = null
      diffEditor.setModel(null)
      modelsRef.current?.original.dispose()
      modelsRef.current?.modified.dispose()
      modelsRef.current = null
      diffEditor.dispose()
    }
  }, [])

  // Update side-by-side vs inline layout mode.
  useEffect(() => {
    editorRef.current?.updateOptions({ renderSideBySide: sideBySide })
  }, [sideBySide])

  // Keep Monaco theme synced when active ElixirForge theme changes.
  useEffect(() => {
    const monaco = ensureMonacoSetup()
    monaco.editor.setTheme(getMonacoThemeName(themeId))
  }, [themeId])

  // Swap models cleanly when the selected pending edit changes.
  useEffect(() => {
    const diffEditor = editorRef.current
    if (!diffEditor) return

    const monaco = ensureMonacoSetup()
    const language = detectMonacoLanguage(edit.relPath)

    const prev = modelsRef.current
    const original = monaco.editor.createModel(edit.baseContent, language)
    const modified = monaco.editor.createModel(edit.proposedContent, language)

    diffEditor.setModel({ original, modified })
    modelsRef.current = { original, modified }

    prev?.original.dispose()
    prev?.modified.dispose()
  }, [edit.id, edit.relPath, edit.baseContent, edit.proposedContent])

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Toolbar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-forge-border bg-forge-panel/60 px-3 text-[11px]">
        <div className="flex min-w-0 items-center gap-2">
          <GitCompareArrows className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
          <span className="truncate font-mono text-slate-100">{edit.relPath}</span>
          <span
            className={`rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ${
              edit.kind === 'create'
                ? 'bg-emerald-500/15 text-emerald-300'
                : edit.kind === 'delete'
                  ? 'bg-rose-500/15 text-rose-300'
                  : 'bg-indigo-500/15 text-indigo-300'
            }`}
          >
            {edit.kind}
          </span>
          <span className="rounded bg-forge-elevated px-1.5 py-0.5 font-mono text-[9px] text-slate-400">
            {edit.originalEol.toUpperCase()}
          </span>
          <span className="hidden text-[10px] text-slate-500 sm:inline">from {edit.source}</span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSideBySide((v) => !v)}
            className="flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-2 py-0.5 text-[10px] text-slate-300 hover:border-indigo-400/40 hover:text-white"
            title={sideBySide ? 'Switch to inline diff' : 'Switch to side-by-side diff'}
          >
            {sideBySide ? <Columns2 className="h-3 w-3" /> : <Rows3 className="h-3 w-3" />}
            <span>{sideBySide ? 'Side-by-Side' : 'Inline'}</span>
          </button>
          <button
            type="button"
            disabled={busy || edit.conflict}
            onClick={() => onAccept(edit.id)}
            className="flex items-center gap-1 rounded bg-emerald-500/20 px-2 py-0.5 text-[11px] font-medium text-emerald-200 ring-1 ring-emerald-400/30 hover:bg-emerald-500/30 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Check className="h-3 w-3" />
            <span>Accept</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onReject(edit.id)}
            className="flex items-center gap-1 rounded bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-200 ring-1 ring-rose-400/25 hover:bg-rose-500/25 disabled:opacity-40"
          >
            <X className="h-3 w-3" />
            <span>Reject</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-forge-elevated hover:text-slate-100"
            title="Close diff"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {edit.conflict && (
        <div className="flex items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300" />
          <span>{edit.conflictReason ?? 'File changed on disk after staging.'}</span>
        </div>
      )}

      {/* Monaco Diff Container */}
      <div ref={containerRef} className="min-h-0 flex-1 w-full bg-[#0b0e14]" />
    </div>
  )
}
