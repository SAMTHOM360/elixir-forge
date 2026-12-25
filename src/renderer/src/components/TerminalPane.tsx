import { useEffect, useRef, useState } from 'react'
import {
  Check,
  Copy,
  Eraser,
  GitBranch,
  Loader2,
  Play,
  ShieldCheck,
  Square,
  Terminal as TerminalIcon
} from 'lucide-react'
import type { CommandAssessmentDto, TerminalRunResultDto, TerminalShellInfoDto } from '@shared/ipc'

interface TerminalPaneProps {
  hasWorkspace: boolean
  workspaceRoot: string | null
  onRequestApproval: (assessment: CommandAssessmentDto, cwd: string) => void
  lastResult?: TerminalRunResultDto | null
  onHide: () => void
}

const QUICK_COMMANDS = [
  { label: 'git status', cmd: 'git status --short' },
  { label: 'git diff', cmd: 'git diff --stat' },
  { label: 'git log', cmd: 'git log --oneline -n 5' },
  { label: 'npm test', cmd: 'npm test' }
]

export default function TerminalPane({
  hasWorkspace,
  workspaceRoot,
  onRequestApproval,
  lastResult,
  onHide
}: TerminalPaneProps) {
  const [shellInfo, setShellInfo] = useState<TerminalShellInfoDto | null>(null)
  const [command, setCommand] = useState<string>('')
  const [entries, setEntries] = useState<TerminalRunResultDto[]>([])
  const [cmdHistory, setCmdHistory] = useState<string[]>([])
  const [historyIdx, setHistoryIdx] = useState<number>(-1)
  const [runningId, setRunningId] = useState<string | null>(null)
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null)
  const endRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    void window.elixir
      .getTerminalShell()
      .then(setShellInfo)
      .catch(() => {})
  }, [workspaceRoot])

  useEffect(() => {
    if (lastResult) {
      setEntries((prev) => [...prev, lastResult])
    }
  }, [lastResult])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [entries.length, runningId])

  const runCommand = async (rawCmd: string) => {
    const trimmed = rawCmd.trim()
    if (!trimmed || runningId || !hasWorkspace) return

    const assessment = await window.elixir.evaluateCommand(trimmed)
    if (assessment.requiresApproval) {
      const cwd = workspaceRoot || shellInfo?.cwd || ''
      onRequestApproval(assessment, cwd)
      setCommand('')
      setCmdHistory((prev) => [trimmed, ...prev.filter((c) => c !== trimmed)].slice(0, 30))
      setHistoryIdx(-1)
      return
    }

    const runId = `term-${Date.now()}`
    setRunningId(runId)
    setCommand('')
    setCmdHistory((prev) => [trimmed, ...prev.filter((c) => c !== trimmed)].slice(0, 30))
    setHistoryIdx(-1)
    try {
      const res = await window.elixir.runTerminalCommand({ runId, command: trimmed })
      setEntries((prev) => [...prev, res])
    } finally {
      setRunningId(null)
    }
  }

  const handleAbort = () => {
    if (!runningId) return
    void window.elixir.abortTerminalCommand(runningId)
  }

  const handleCopyEntry = async (entry: TerminalRunResultDto, idx: number) => {
    const text = [`$ ${entry.command}`, entry.stdout, entry.stderr].filter(Boolean).join('\n')
    await navigator.clipboard.writeText(text)
    setCopiedIdx(idx)
    setTimeout(() => setCopiedIdx((curr) => (curr === idx ? null : curr)), 1200)
  }

  return (
    <div className="flex h-56 shrink-0 flex-col border-t border-forge-border bg-[#090c11]">
      {/* Header */}
      <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-forge-border bg-forge-panel/60 px-3 text-[11px]">
        <div className="flex min-w-0 items-center gap-2">
          <TerminalIcon className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
          <span className="font-medium text-slate-200">Terminal</span>
          <span className="rounded bg-forge-elevated px-1.5 py-0.5 font-mono text-[9px] text-slate-400">
            {shellInfo?.label ?? 'shell'}
          </span>
          <span className="flex items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[9px] text-emerald-300">
            <ShieldCheck className="h-2.5 w-2.5" />
            Guard ON
          </span>
          <div className="ml-1 hidden items-center gap-1 sm:flex">
            {QUICK_COMMANDS.map((q) => (
              <button
                key={q.cmd}
                type="button"
                disabled={!hasWorkspace || Boolean(runningId)}
                onClick={() => void runCommand(q.cmd)}
                className="flex items-center gap-1 rounded border border-forge-border bg-forge-elevated/80 px-1.5 py-0.5 font-mono text-[9px] text-slate-300 hover:border-indigo-400/40 hover:text-white disabled:opacity-35"
              >
                {q.cmd.startsWith('git') && <GitBranch className="h-2.5 w-2.5 text-amber-300" />}
                <span>{q.label}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {entries.length > 0 && (
            <button
              type="button"
              onClick={() => setEntries([])}
              className="flex items-center gap-1 text-[10px] text-slate-400 hover:text-slate-200"
              title="Clear terminal output"
            >
              <Eraser className="h-3 w-3" />
              <span>Clear</span>
            </button>
          )}
          <button
            type="button"
            onClick={onHide}
            className="text-[10px] text-slate-400 hover:text-slate-200"
          >
            Hide
          </button>
        </div>
      </div>

      {/* Output Scroll Area */}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2 font-mono text-[11px]">
        {!hasWorkspace ? (
          <p className="text-slate-500">Open a workspace folder to run guarded commands inside its Folder Jail.</p>
        ) : entries.length === 0 ? (
          <p className="text-slate-500">
            Ready in {workspaceRoot ?? 'workspace'} — click a quick git/test button or type a command below.
          </p>
        ) : (
          entries.map((entry, idx) => (
            <div key={idx} className="rounded border border-forge-border/60 bg-forge-bg/60 p-2">
              <div className="flex items-center justify-between gap-2 text-[10px]">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-indigo-300">$ {entry.command}</span>
                  <span
                    className={`shrink-0 rounded px-1 py-0.5 text-[9px] ${
                      entry.ok
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-rose-500/15 text-rose-300'
                    }`}
                  >
                    exit {entry.exitCode ?? 'err'} · {entry.durationMs}ms
                  </span>
                  {entry.truncated && (
                    <span className="shrink-0 rounded bg-amber-500/15 px-1 py-0.5 text-[9px] text-amber-300">
                      truncated
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyEntry(entry, idx)}
                  className="shrink-0 text-slate-500 hover:text-slate-200"
                  title="Copy command output"
                >
                  {copiedIdx === idx ? (
                    <Check className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
              </div>
              {entry.error && <pre className="mt-1 whitespace-pre-wrap text-rose-300">{entry.error}</pre>}
              {entry.stdout && <pre className="mt-1 whitespace-pre-wrap text-slate-200">{entry.stdout}</pre>}
              {entry.stderr && <pre className="mt-1 whitespace-pre-wrap text-amber-200/90">{entry.stderr}</pre>}
            </div>
          ))
        )}
        {runningId && (
          <div className="flex items-center gap-2 text-[10px] text-indigo-300">
            <Loader2 className="h-3 w-3 animate-spin" />
            <span>Running command...</span>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Command Input */}
      <div className="flex h-9 shrink-0 items-center gap-2 border-t border-forge-border bg-forge-panel/40 px-3">
        <span className="font-mono text-xs text-indigo-400">$</span>
        <input
          type="text"
          disabled={!hasWorkspace || Boolean(runningId)}
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void runCommand(command)
            } else if (e.key === 'ArrowUp' && cmdHistory.length > 0) {
              e.preventDefault()
              const next = Math.min(historyIdx + 1, cmdHistory.length - 1)
              setHistoryIdx(next)
              setCommand(cmdHistory[next] ?? '')
            } else if (e.key === 'ArrowDown') {
              e.preventDefault()
              const next = historyIdx - 1
              setHistoryIdx(next)
              setCommand(next >= 0 ? (cmdHistory[next] ?? '') : '')
            }
          }}
          placeholder={
            hasWorkspace
              ? 'Type command (e.g. git status, git diff, npm test, git commit -m "...")...'
              : 'Open a folder first...'
          }
          className="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-slate-100 placeholder:text-slate-600 focus:outline-none disabled:opacity-50"
        />
        {runningId ? (
          <button
            type="button"
            onClick={handleAbort}
            className="flex items-center gap-1 rounded bg-rose-500/20 px-2 py-1 text-[10px] font-medium text-rose-200 ring-1 ring-rose-400/30"
          >
            <Square className="h-2.5 w-2.5" />
            <span>Stop</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={!hasWorkspace || !command.trim()}
            onClick={() => void runCommand(command)}
            className="flex items-center gap-1 rounded bg-indigo-500/20 px-2 py-1 text-[10px] font-medium text-indigo-200 ring-1 ring-indigo-400/30 hover:bg-indigo-500/30 disabled:opacity-40"
          >
            <Play className="h-2.5 w-2.5" />
            <span>Run</span>
          </button>
        )}
      </div>
    </div>
  )
}
