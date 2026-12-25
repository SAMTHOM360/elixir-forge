import { AlertTriangle, Ban, FolderLock, Play, ShieldAlert, X } from 'lucide-react'
import type { CommandAssessmentDto } from '@shared/ipc'

interface CommandApprovalModalProps {
  assessment: CommandAssessmentDto
  cwd: string
  sourceLabel?: string
  busy?: boolean
  onApproveOnce: () => void
  onCancel: () => void
}

export default function CommandApprovalModal({
  assessment,
  cwd,
  sourceLabel,
  busy,
  onApproveOnce,
  onCancel
}: CommandApprovalModalProps) {
  const blocked = assessment.risk === 'blocked'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-lg rounded-2xl border border-forge-border bg-forge-panel p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            {blocked ? (
              <Ban className="h-4 w-4 text-rose-400" />
            ) : (
              <ShieldAlert className="h-4 w-4 text-amber-300" />
            )}
            <h2 className="text-sm font-semibold text-slate-100">
              {blocked ? 'Command Blocked by CommandGuard' : 'Single-Use Command Approval'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="rounded p-1 text-slate-400 hover:bg-forge-elevated hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2 text-[10px]">
          <span
            className={`rounded px-1.5 py-0.5 font-semibold uppercase ${
              blocked
                ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/35'
                : 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/35'
            }`}
          >
            {assessment.risk}
          </span>
          {sourceLabel && (
            <span className="rounded bg-forge-elevated px-1.5 py-0.5 text-slate-300">
              Source: {sourceLabel}
            </span>
          )}
          <span className="flex items-center gap-1 rounded bg-forge-bg px-1.5 py-0.5 font-mono text-slate-400">
            <FolderLock className="h-3 w-3 text-emerald-400" />
            {cwd}
          </span>
        </div>

        <pre className="mt-3 overflow-x-auto rounded-lg border border-forge-border bg-forge-bg p-3 font-mono text-xs text-slate-100">
          {assessment.command}
        </pre>

        {assessment.reasons.length > 0 && (
          <div
            className={`mt-3 space-y-1 rounded-lg border p-2.5 text-[11px] ${
              blocked
                ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
            }`}
          >
            {assessment.reasons.map((r, idx) => (
              <div key={idx} className="flex items-start gap-1.5">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{r}</span>
              </div>
            ))}
          </div>
        )}

        <p className="mt-2.5 text-[11px] text-slate-400">
          {blocked
            ? 'This command matches a catastrophic safety rule and cannot be approved inside ElixirForge.'
            : 'Approving issues a single-use token bound to this exact command and folder. It cannot be replayed.'}
        </p>

        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-forge-border bg-forge-elevated px-3 py-1.5 text-xs text-slate-200 hover:text-white"
          >
            Cancel
          </button>
          {!blocked && (
            <button
              type="button"
              disabled={busy}
              onClick={onApproveOnce}
              className="flex items-center gap-1.5 rounded-lg bg-amber-500/25 px-3 py-1.5 text-xs font-medium text-amber-100 ring-1 ring-amber-400/40 hover:bg-amber-500/35 disabled:opacity-40"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Approve Once &amp; Run</span>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
