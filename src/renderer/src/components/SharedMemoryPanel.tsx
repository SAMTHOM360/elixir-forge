import { useEffect, useState } from 'react'
import {
  ArrowLeftRight,
  Brain,
  ChevronDown,
  ChevronUp,
  Plus,
  RotateCcw,
  Trash2
} from 'lucide-react'
import type { MemorySnapshotDto, TaskMetaPatchDto } from '@shared/ipc'

interface SharedMemoryPanelProps {
  hasWorkspace: boolean
  snapshot: MemorySnapshotDto | null
  busy: boolean
  onUpdateMeta: (patch: TaskMetaPatchDto) => Promise<void>
  onAddChecklist: (text: string) => Promise<void>
  onToggleChecklist: (id: string) => Promise<void>
  onRemoveChecklist: (id: string) => Promise<void>
  onAddDecision: (text: string) => Promise<void>
  onRemoveDecision: (id: string) => Promise<void>
  onReset: () => Promise<void>
  onOpenHandoff: () => void
}

export default function SharedMemoryPanel({
  hasWorkspace,
  snapshot,
  busy,
  onUpdateMeta,
  onAddChecklist,
  onToggleChecklist,
  onRemoveChecklist,
  onAddDecision,
  onRemoveDecision,
  onReset,
  onOpenHandoff
}: SharedMemoryPanelProps) {
  const [expanded, setExpanded] = useState<boolean>(false)
  const [tab, setTab] = useState<'task' | 'decisions' | 'log'>('task')

  const [goalDraft, setGoalDraft] = useState<string>('')
  const [nextDraft, setNextDraft] = useState<string>('')
  const [errorDraft, setErrorDraft] = useState<string>('')
  const [newCheckText, setNewCheckText] = useState<string>('')
  const [newDecisionText, setNewDecisionText] = useState<string>('')

  useEffect(() => {
    setGoalDraft(snapshot?.state.goal ?? '')
    setNextDraft(snapshot?.state.nextStep ?? '')
    setErrorDraft(snapshot?.state.activeError ?? '')
  }, [snapshot?.state.goal, snapshot?.state.nextStep, snapshot?.state.activeError])

  const doneCount = snapshot?.state.checklist.filter((i) => i.done).length ?? 0
  const totalCount = snapshot?.state.checklist.length ?? 0

  const commitMetaIfChanged = (field: keyof TaskMetaPatchDto, value: string) => {
    if (!snapshot) return
    const current = snapshot.state[field] ?? ''
    if (current !== value) {
      void onUpdateMeta({ [field]: value })
    }
  }

  return (
    <div className="shrink-0 border-t border-forge-border bg-forge-panel">
      {/* Toggle Header */}
      <div className="flex h-8 items-center justify-between px-2.5">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[10px] font-semibold tracking-wider text-slate-300 uppercase hover:text-white"
        >
          <Brain className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
          <span className="truncate">Shared Memory</span>
          {totalCount > 0 && (
            <span className="rounded bg-forge-elevated px-1 py-0.2 font-mono text-[9px] text-slate-400">
              {doneCount}/{totalCount}
            </span>
          )}
          {expanded ? (
            <ChevronDown className="ml-auto h-3 w-3 text-slate-500" />
          ) : (
            <ChevronUp className="ml-auto h-3 w-3 text-slate-500" />
          )}
        </button>
        {hasWorkspace && (
          <button
            type="button"
            onClick={onOpenHandoff}
            className="ml-1.5 flex shrink-0 items-center gap-1 rounded bg-indigo-500/20 px-1.5 py-0.5 text-[9px] font-medium text-indigo-200 ring-1 ring-indigo-400/25 hover:bg-indigo-500/30"
            title="Generate Handoff Brief & switch AI tab"
          >
            <ArrowLeftRight className="h-2.5 w-2.5" />
            <span>Brief</span>
          </button>
        )}
      </div>

      {!expanded ? (
        snapshot && (snapshot.state.goal || snapshot.state.nextStep) ? (
          <p className="truncate px-2.5 pb-2 text-[10px] text-slate-400">
            {snapshot.state.nextStep || snapshot.state.goal}
          </p>
        ) : null
      ) : !hasWorkspace ? (
        <p className="px-2.5 pb-2.5 text-[10px] text-slate-500">
          Open a project folder to persist task memory &amp; handoff logs.
        </p>
      ) : (
        <div className="max-h-64 overflow-y-auto border-t border-forge-border/60 p-2">
          {/* Sub-tabs */}
          <div className="mb-2 flex items-center gap-1">
            {(['task', 'decisions', 'log'] as const).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`rounded px-2 py-0.5 text-[10px] capitalize transition ${
                  tab === id
                    ? 'bg-forge-elevated font-medium text-indigo-200'
                    : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                {id === 'log' ? `Log (${snapshot?.events.length ?? 0})` : id}
              </button>
            ))}
            <button
              type="button"
              disabled={busy}
              onClick={() => void onReset()}
              className="ml-auto rounded p-1 text-slate-500 hover:bg-forge-elevated hover:text-amber-300 disabled:opacity-40"
              title="Reset task memory"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          </div>

          {tab === 'task' && (
            <div className="space-y-1.5">
              <div>
                <label className="text-[9px] font-semibold text-slate-500 uppercase">Goal</label>
                <input
                  type="text"
                  value={goalDraft}
                  onChange={(e) => setGoalDraft(e.target.value)}
                  onBlur={() => commitMetaIfChanged('goal', goalDraft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur()
                  }}
                  placeholder="What are we building?"
                  className="mt-0.5 w-full rounded border border-forge-border bg-forge-bg px-1.5 py-1 text-[10px] text-slate-200 placeholder:text-slate-600 focus:border-indigo-400/50 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-[9px] font-semibold text-slate-500 uppercase">Next Step</label>
                <input
                  type="text"
                  value={nextDraft}
                  onChange={(e) => setNextDraft(e.target.value)}
                  onBlur={() => commitMetaIfChanged('nextStep', nextDraft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur()
                  }}
                  placeholder="Exact next action for next AI"
                  className="mt-0.5 w-full rounded border border-forge-border bg-forge-bg px-1.5 py-1 text-[10px] text-slate-200 placeholder:text-slate-600 focus:border-indigo-400/50 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-[9px] font-semibold text-slate-500 uppercase">Active Error</label>
                <input
                  type="text"
                  value={errorDraft}
                  onChange={(e) => setErrorDraft(e.target.value)}
                  onBlur={() => commitMetaIfChanged('activeError', errorDraft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur()
                  }}
                  placeholder="Current error or blocker (optional)"
                  className="mt-0.5 w-full rounded border border-forge-border bg-forge-bg px-1.5 py-1 text-[10px] text-amber-200 placeholder:text-slate-600 focus:border-amber-400/50 focus:outline-none"
                />
              </div>

              {/* Checklist */}
              <div className="pt-1">
                <div className="space-y-1">
                  {(snapshot?.state.checklist ?? []).map((item) => (
                    <div key={item.id} className="flex items-center gap-1.5 text-[10px]">
                      <input
                        type="checkbox"
                        checked={item.done}
                        onChange={() => void onToggleChecklist(item.id)}
                        className="h-3 w-3 shrink-0 accent-emerald-400"
                      />
                      <span
                        className={`min-w-0 flex-1 truncate ${
                          item.done ? 'text-slate-500 line-through' : 'text-slate-300'
                        }`}
                        title={item.text}
                      >
                        {item.text}
                      </span>
                      <button
                        type="button"
                        onClick={() => void onRemoveChecklist(item.id)}
                        className="text-slate-600 hover:text-rose-300"
                      >
                        <Trash2 className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  ))}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (!newCheckText.trim()) return
                    const txt = newCheckText.trim()
                    setNewCheckText('')
                    void onAddChecklist(txt)
                  }}
                  className="mt-1.5 flex items-center gap-1"
                >
                  <input
                    type="text"
                    value={newCheckText}
                    onChange={(e) => setNewCheckText(e.target.value)}
                    placeholder="Add checklist item..."
                    className="min-w-0 flex-1 rounded border border-forge-border bg-forge-bg px-1.5 py-0.5 text-[10px] text-slate-200 placeholder:text-slate-600 focus:border-indigo-400/50 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={busy || !newCheckText.trim()}
                    className="rounded border border-forge-border bg-forge-elevated p-1 text-slate-300 hover:text-white disabled:opacity-40"
                  >
                    <Plus className="h-2.5 w-2.5" />
                  </button>
                </form>
              </div>
            </div>
          )}

          {tab === 'decisions' && (
            <div className="space-y-1.5">
              {(snapshot?.state.decisions ?? []).length === 0 ? (
                <p className="text-[10px] text-slate-500">No key decisions logged yet.</p>
              ) : (
                (snapshot?.state.decisions ?? []).map((dec) => (
                  <div
                    key={dec.id}
                    className="flex items-start justify-between gap-1.5 rounded border border-forge-border bg-forge-bg/60 p-1.5 text-[10px] text-slate-300"
                  >
                    <span className="leading-snug">{dec.text}</span>
                    <button
                      type="button"
                      onClick={() => void onRemoveDecision(dec.id)}
                      className="shrink-0 text-slate-600 hover:text-rose-300"
                    >
                      <Trash2 className="h-2.5 w-2.5" />
                    </button>
                  </div>
                ))
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!newDecisionText.trim()) return
                  const txt = newDecisionText.trim()
                  setNewDecisionText('')
                  void onAddDecision(txt)
                }}
                className="flex items-center gap-1"
              >
                <input
                  type="text"
                  value={newDecisionText}
                  onChange={(e) => setNewDecisionText(e.target.value)}
                  placeholder="Record key decision..."
                  className="min-w-0 flex-1 rounded border border-forge-border bg-forge-bg px-1.5 py-0.5 text-[10px] text-slate-200 placeholder:text-slate-600 focus:border-indigo-400/50 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy || !newDecisionText.trim()}
                  className="rounded border border-forge-border bg-forge-elevated p-1 text-slate-300 hover:text-white disabled:opacity-40"
                >
                  <Plus className="h-2.5 w-2.5" />
                </button>
              </form>
            </div>
          )}

          {tab === 'log' && (
            <div className="space-y-1">
              {(snapshot?.events ?? []).length === 0 ? (
                <p className="text-[10px] text-slate-500">No activity logged yet.</p>
              ) : (
                (snapshot?.events ?? []).slice(0, 12).map((evt) => (
                  <div
                    key={evt.id}
                    className="rounded border border-forge-border/60 bg-forge-bg/60 px-1.5 py-1 text-[10px]"
                  >
                    <span className="mr-1 rounded bg-forge-elevated px-1 py-0.2 font-mono text-[8px] text-indigo-300 uppercase">
                      {evt.kind}
                    </span>
                    <span className="text-slate-300">{evt.summary}</span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
