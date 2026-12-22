import { useMemo } from 'react'
import { AlertTriangle, Check, GitCompareArrows, X } from 'lucide-react'
import type { PendingEditDto } from '@shared/ipc'

interface SimpleDiffViewProps {
  edit: PendingEditDto
  busy: boolean
  onAccept: (id: string) => void
  onReject: (id: string) => void
  onClose: () => void
}

interface DiffRow {
  leftNum: number | null
  leftText: string
  rightNum: number | null
  rightText: string
  kind: 'same' | 'changed' | 'added' | 'removed'
}

function buildSideBySideRows(base: string, proposed: string): DiffRow[] {
  const leftLines = base === '' ? [] : base.split('\n')
  const rightLines = proposed === '' ? [] : proposed.split('\n')
  const maxLen = Math.max(leftLines.length, rightLines.length)
  const rows: DiffRow[] = []

  for (let i = 0; i < maxLen; i += 1) {
    const hasL = i < leftLines.length
    const hasR = i < rightLines.length
    const l = hasL ? leftLines[i] : ''
    const r = hasR ? rightLines[i] : ''

    if (hasL && hasR) {
      rows.push({
        leftNum: i + 1,
        leftText: l,
        rightNum: i + 1,
        rightText: r,
        kind: l === r ? 'same' : 'changed'
      })
    } else if (hasL) {
      rows.push({
        leftNum: i + 1,
        leftText: l,
        rightNum: null,
        rightText: '',
        kind: 'removed'
      })
    } else {
      rows.push({
        leftNum: null,
        leftText: '',
        rightNum: i + 1,
        rightText: r,
        kind: 'added'
      })
    }
  }

  return rows
}

export default function SimpleDiffView({
  edit,
  busy,
  onAccept,
  onReject,
  onClose
}: SimpleDiffViewProps) {
  const rows = useMemo(
    () => buildSideBySideRows(edit.baseContent, edit.proposedContent),
    [edit.baseContent, edit.proposedContent]
  )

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
          <span className="text-[10px] text-slate-500">from {edit.source}</span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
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

      {/* Column headers */}
      <div className="grid shrink-0 grid-cols-2 border-b border-forge-border bg-forge-panel/30 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
        <div className="border-r border-forge-border px-3 py-1">On Disk (Before)</div>
        <div className="px-3 py-1">Proposed (After) — Monaco lands in Chunk 1.3b</div>
      </div>

      {/* Rows */}
      <div className="min-h-0 flex-1 overflow-auto font-mono text-[11px] leading-5">
        {rows.length === 0 ? (
          <div className="p-4 text-center text-slate-500">Empty file</div>
        ) : (
          rows.map((row, idx) => {
            const leftBg =
              row.kind === 'removed' || row.kind === 'changed'
                ? 'bg-rose-500/10 text-rose-100'
                : 'text-slate-400'
            const rightBg =
              row.kind === 'added' || row.kind === 'changed'
                ? 'bg-emerald-500/10 text-emerald-100'
                : 'text-slate-300'
            return (
              <div key={idx} className="grid grid-cols-2 border-b border-forge-border/30">
                <div className={`flex min-w-0 border-r border-forge-border/60 ${leftBg}`}>
                  <span className="w-9 shrink-0 select-none px-1.5 text-right text-[10px] text-slate-600">
                    {row.leftNum ?? ''}
                  </span>
                  <pre className="min-w-0 flex-1 whitespace-pre-wrap break-all px-2">
                    {row.leftText}
                  </pre>
                </div>
                <div className={`flex min-w-0 ${rightBg}`}>
                  <span className="w-9 shrink-0 select-none px-1.5 text-right text-[10px] text-slate-600">
                    {row.rightNum ?? ''}
                  </span>
                  <pre className="min-w-0 flex-1 whitespace-pre-wrap break-all px-2">
                    {row.rightText}
                  </pre>
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
