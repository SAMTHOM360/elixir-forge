import {
  AlertTriangle,
  Check,
  CheckCheck,
  FlaskConical,
  GitCompareArrows,
  History,
  RotateCcw,
  Trash2,
  X
} from 'lucide-react'
import type { CheckpointSummaryDto, EditExecutionModeDto, PendingEditDto } from '@shared/ipc'

interface StagingPaneProps {
  hasWorkspace: boolean
  pending: PendingEditDto[]
  checkpoints: CheckpointSummaryDto[]
  activeEditId: string | null
  busy: boolean
  error: string | null
  editMode: EditExecutionModeDto
  onToggleEditMode: (mode: EditExecutionModeDto) => void
  onSelectEdit: (id: string) => void
  onAccept: (id: string) => void
  onAcceptAll: () => void
  onReject: (id: string) => void
  onRejectAll: () => void
  onRestoreCheckpoint: (id: string) => void
  onStageTestEdit: () => void
}

function shortTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export default function StagingPane({
  hasWorkspace,
  pending,
  checkpoints,
  activeEditId,
  busy,
  error,
  editMode,
  onToggleEditMode,
  onSelectEdit,
  onAccept,
  onAcceptAll,
  onReject,
  onRejectAll,
  onRestoreCheckpoint,
  onStageTestEdit
}: StagingPaneProps) {
  const hasConflict = pending.some((e) => e.conflict)

  return (
    <section className="flex w-80 shrink-0 flex-col border-l border-forge-border bg-forge-panel">
      {/* Header */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-forge-border px-3">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
          <GitCompareArrows className="h-3.5 w-3.5" />
          <span>Staging Diff</span>
        </div>
        <div className="flex items-center gap-1.5">
          {hasWorkspace && (
            <button
              type="button"
              disabled={busy}
              onClick={onStageTestEdit}
              className="flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-1.5 py-0.5 text-[9px] font-medium text-indigo-300 hover:border-indigo-400/40 hover:text-indigo-200 disabled:opacity-40"
              title="Stage a harmless test edit to verify diff review & rollback"
            >
              <FlaskConical className="h-2.5 w-2.5" />
              <span>Test</span>
            </button>
          )}
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
              pending.length > 0
                ? 'bg-indigo-500/20 text-indigo-200'
                : 'bg-forge-elevated text-slate-400'
            }`}
          >
            {pending.length} pending
          </span>
        </div>
      </div>

      {/* Edit Mode Toggle */}
      <div className="flex items-center justify-between border-b border-forge-border bg-forge-bg/40 px-3 py-1.5 text-[10px]">
        <span className="text-slate-400">AI Edits:</span>
        <div className="inline-flex rounded border border-forge-border bg-forge-elevated p-0.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => onToggleEditMode('stage')}
            className={`rounded px-2 py-0.5 text-[10px] font-medium transition ${
              editMode === 'stage'
                ? 'bg-indigo-500/25 text-indigo-200 ring-1 ring-indigo-400/30'
                : 'text-slate-400 hover:text-slate-200'
            }`}
            title="AI tool edits queue in Staging Diff for manual review before applying"
          >
            Review Diff
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onToggleEditMode('auto-apply-checkpoint')}
            className={`rounded px-2 py-0.5 text-[10px] font-medium transition ${
              editMode === 'auto-apply-checkpoint'
                ? 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/30'
                : 'text-slate-400 hover:text-slate-200'
            }`}
            title="AI tool edits auto-apply immediately with an atomic Checkpoint snapshot for 1-click rollback"
          >
            Auto-Apply
          </button>
        </div>
      </div>

      {error && (
        <div className="m-2 rounded-md border border-rose-500/30 bg-rose-500/10 p-2 text-[11px] text-rose-200 whitespace-pre-wrap">
          {error}
        </div>
      )}

      {/* Batch bar */}
      {pending.length > 0 && (
        <div className="flex items-center gap-1.5 border-b border-forge-border px-2.5 py-1.5">
          <button
            type="button"
            disabled={busy || hasConflict}
            onClick={onAcceptAll}
            className="flex flex-1 items-center justify-center gap-1 rounded bg-emerald-500/20 px-2 py-1 text-[11px] font-medium text-emerald-200 ring-1 ring-emerald-400/30 hover:bg-emerald-500/30 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <CheckCheck className="h-3 w-3" />
            <span>Accept All</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onRejectAll}
            className="flex items-center justify-center gap-1 rounded border border-forge-border bg-forge-elevated px-2 py-1 text-[11px] text-slate-300 hover:border-rose-400/30 hover:text-rose-200 disabled:opacity-40"
          >
            <Trash2 className="h-3 w-3" />
            <span>Reject All</span>
          </button>
        </div>
      )}

      {/* Pending Edits List */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {pending.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center p-5 text-center">
            <div className="mb-3 rounded-xl border border-dashed border-forge-border bg-forge-bg/60 p-3">
              <GitCompareArrows className="h-5 w-5 text-slate-500" />
            </div>
            <p className="text-xs font-medium text-slate-300">
              {editMode === 'auto-apply-checkpoint' ? 'Auto-Apply Active' : 'Zero pending changes'}
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
              {editMode === 'auto-apply-checkpoint'
                ? 'AI tool edits auto-apply immediately with an atomic Checkpoint snapshot saved below for 1-click rollback.'
                : 'AI-proposed edits queue here for side-by-side review before touching disk.'}
            </p>
          </div>
        ) : (
          <div className="space-y-1 p-2">
            {pending.map((edit) => {
              const selected = edit.id === activeEditId
              const badge =
                edit.kind === 'create'
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : edit.kind === 'delete'
                    ? 'bg-rose-500/15 text-rose-300'
                    : 'bg-indigo-500/15 text-indigo-300'
              const shortKind =
                edit.kind === 'create' ? 'NEW' : edit.kind === 'delete' ? 'DEL' : 'MOD'

              return (
                <div
                  key={edit.id}
                  className={`rounded-lg border p-2 transition ${
                    selected
                      ? 'border-indigo-400/50 bg-indigo-500/10'
                      : 'border-forge-border bg-forge-bg/60 hover:border-slate-600'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectEdit(edit.id)}
                    className="flex w-full items-center justify-between gap-2 text-left"
                  >
                    <span className="truncate font-mono text-[11px] text-slate-200">
                      {edit.relPath}
                    </span>
                    <span className={`shrink-0 rounded px-1 py-0.2 text-[9px] font-bold ${badge}`}>
                      {shortKind}
                    </span>
                  </button>
                  <div className="mt-1.5 flex items-center justify-between">
                    <span className="flex items-center gap-1 text-[10px] text-slate-500">
                      {edit.conflict && <AlertTriangle className="h-3 w-3 text-amber-300" />}
                      <span>
                        {edit.conflict ? 'Conflict' : `${edit.source} · ${edit.originalEol.toUpperCase()}`}
                      </span>
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busy || edit.conflict}
                        onClick={() => onAccept(edit.id)}
                        className="rounded p-1 text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-30"
                        title="Accept edit"
                      >
                        <Check className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onReject(edit.id)}
                        className="rounded p-1 text-rose-300 hover:bg-rose-500/20 disabled:opacity-30"
                        title="Reject edit"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Checkpoints Footer */}
      <div className="max-h-48 shrink-0 overflow-y-auto border-t border-forge-border p-2.5">
        <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
          <History className="h-3 w-3" />
          <span>Checkpoints ({checkpoints.length})</span>
        </div>
        {checkpoints.length === 0 ? (
          <p className="text-[10px] text-slate-500">
            Snapshots are created automatically before applying accepted edits.
          </p>
        ) : (
          <div className="space-y-1">
            {checkpoints.slice(0, 6).map((cp) => (
              <div
                key={cp.id}
                className="flex items-center justify-between gap-2 rounded border border-forge-border bg-forge-bg/60 px-2 py-1"
              >
                <div className="min-w-0">
                  <p className="truncate text-[10px] font-medium text-slate-300">{cp.label}</p>
                  <p className="text-[9px] text-slate-500">
                    {shortTime(cp.createdAt)} · {cp.fileCount} file{cp.fileCount === 1 ? '' : 's'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onRestoreCheckpoint(cp.id)}
                  className="flex shrink-0 items-center gap-1 rounded border border-forge-border bg-forge-elevated px-1.5 py-0.5 text-[9px] text-amber-200 hover:border-amber-400/40 disabled:opacity-40"
                  title="Rollback to this snapshot"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                  <span>Rollback</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
