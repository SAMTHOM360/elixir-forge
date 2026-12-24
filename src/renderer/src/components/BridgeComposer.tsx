import { useState } from 'react'
import {
  AlertTriangle,
  Chrome,
  ClipboardPaste,
  Download,
  Loader2,
  Send,
  Square
} from 'lucide-react'

interface BridgeComposerProps {
  activeTargetLabel: string | null
  isCdpTarget: boolean
  selectedFileCount: number
  busy: boolean
  watching: boolean
  watchStatus: string
  limitWarning: string | null
  followUpMarkdown: string
  bridgeErrors: string[]
  onSendPrompt: (opts: {
    promptText: string
    includeContext: boolean
    includeInstructions: boolean
    autoSend: boolean
    autoCapture: boolean
    autoReplyReads: boolean
  }) => Promise<boolean>
  onCaptureAndStage: () => Promise<void>
  onPasteAndStage: () => Promise<void>
  onSendFollowUp: (markdown: string, autoSend: boolean) => Promise<void>
  onStopWatching: () => void
  onOpenCdpModal: () => void
  onOpenHandoff: () => void
  onDismissAlerts: () => void
}

export default function BridgeComposer({
  activeTargetLabel,
  isCdpTarget,
  selectedFileCount,
  busy,
  watching,
  watchStatus,
  limitWarning,
  followUpMarkdown,
  bridgeErrors,
  onSendPrompt,
  onCaptureAndStage,
  onPasteAndStage,
  onSendFollowUp,
  onStopWatching,
  onOpenCdpModal,
  onOpenHandoff,
  onDismissAlerts
}: BridgeComposerProps) {
  const [prompt, setPrompt] = useState('')
  const [includeContext, setIncludeContext] = useState(true)
  const [includeInstructions, setIncludeInstructions] = useState(true)
  const [autoSend, setAutoSend] = useState(true)
  const [autoCapture, setAutoCapture] = useState(true)
  const [autoReplyReads, setAutoReplyReads] = useState(true)

  const handleSubmit = async () => {
    if (!prompt.trim() && !(includeContext && selectedFileCount > 0)) return
    const ok = await onSendPrompt({
      promptText: prompt,
      includeContext,
      includeInstructions,
      autoSend,
      autoCapture,
      autoReplyReads
    })
    if (ok) setPrompt('')
  }

  return (
    <div className="shrink-0 border-t border-forge-border bg-forge-panel/90 p-2.5">
      {/* Alerts */}
      {limitWarning && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300" />
            <span>
              Possible limit hit (<span className="font-mono">{limitWarning}</span>). Switch to
              another account tab or Chrome CDP!
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onOpenHandoff}
              className="rounded bg-amber-500/25 px-2 py-0.5 text-[10px] font-medium text-amber-100 ring-1 ring-amber-400/35 hover:bg-amber-500/35"
            >
              Switch &amp; Handoff &rarr;
            </button>
            <button type="button" onClick={onDismissAlerts} className="text-[10px] underline">
              Dismiss
            </button>
          </div>
        </div>
      )}

      {bridgeErrors.length > 0 && (
        <div className="mb-2 flex items-start justify-between gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200">
          <div className="space-y-0.5">
            {bridgeErrors.slice(0, 3).map((err, i) => (
              <p key={i}>{err}</p>
            ))}
          </div>
          <button type="button" onClick={onDismissAlerts} className="shrink-0 text-[10px] underline">
            Dismiss
          </button>
        </div>
      )}

      {watching && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-200">
          <div className="flex items-center gap-1.5">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-emerald-300" />
            <span>{watchStatus || 'Watching AI response — will Capture & Stage when done...'}</span>
          </div>
          <button
            type="button"
            onClick={onStopWatching}
            className="flex shrink-0 items-center gap-1 rounded border border-emerald-400/30 bg-emerald-500/20 px-2 py-0.5 text-[10px] font-medium text-emerald-100 hover:bg-emerald-500/30"
          >
            <Square className="h-2.5 w-2.5" />
            <span>Stop</span>
          </button>
        </div>
      )}

      {followUpMarkdown && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-indigo-400/30 bg-indigo-500/10 px-2.5 py-1.5 text-[11px] text-indigo-200">
          <span>AI requested workspace files/search. Results ready to send back.</span>
          <button
            type="button"
            disabled={busy || !activeTargetLabel}
            onClick={() => void onSendFollowUp(followUpMarkdown, autoSend)}
            className="shrink-0 rounded bg-indigo-500/30 px-2 py-0.5 font-medium text-indigo-100 hover:bg-indigo-500/40 disabled:opacity-40"
          >
            Send Results to AI
          </button>
        </div>
      )}

      {/* Options + Target Bar */}
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenCdpModal}
            className={`flex items-center gap-1 rounded px-1.5 py-0.5 font-medium transition ${
              isCdpTarget
                ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/30'
                : 'border border-forge-border bg-forge-elevated text-slate-300 hover:text-white'
            }`}
            title="Launch or attach real Google Chrome (recommended for Google AI Studio)"
          >
            <Chrome className="h-3 w-3" />
            <span>{activeTargetLabel ?? 'No target'}</span>
          </button>

          <label className="flex cursor-pointer items-center gap-1">
            <input
              type="checkbox"
              checked={includeContext}
              onChange={(e) => setIncludeContext(e.target.checked)}
              className="accent-indigo-400"
            />
            <span>+ Files ({selectedFileCount})</span>
          </label>

          <label className="flex cursor-pointer items-center gap-1" title="Include ElixirForge block format guide">
            <input
              type="checkbox"
              checked={includeInstructions}
              onChange={(e) => setIncludeInstructions(e.target.checked)}
              className="accent-indigo-400"
            />
            <span>+ Block Rules</span>
          </label>

          <label className="flex cursor-pointer items-center gap-1">
            <input
              type="checkbox"
              checked={autoSend}
              onChange={(e) => setAutoSend(e.target.checked)}
              className="accent-indigo-400"
            />
            <span>Auto-Send</span>
          </label>

          {autoSend && (
            <label
              className="flex cursor-pointer items-center gap-1"
              title="Automatically watch streaming and run Capture & Stage when AI finishes"
            >
              <input
                type="checkbox"
                checked={autoCapture}
                onChange={(e) => setAutoCapture(e.target.checked)}
                className="accent-emerald-400"
              />
              <span>Auto-Capture</span>
            </label>
          )}

          {autoSend && autoCapture && (
            <label
              className="flex cursor-pointer items-center gap-1"
              title="Automatically send requested read/search results back to AI (max 3 hops)"
            >
              <input
                type="checkbox"
                checked={autoReplyReads}
                onChange={(e) => setAutoReplyReads(e.target.checked)}
                className="accent-emerald-400"
              />
              <span>Auto-Reply</span>
            </label>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void onPasteAndStage()}
            className="flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-2 py-0.5 text-[10px] text-slate-200 hover:border-indigo-400/40 disabled:opacity-40"
            title="Parse elixir-* blocks from clipboard into Staging Diff (fallback if DOM changes)"
          >
            <ClipboardPaste className="h-3 w-3" />
            <span>Paste &amp; Stage</span>
          </button>
          <button
            type="button"
            disabled={busy || !activeTargetLabel}
            onClick={() => void onCaptureAndStage()}
            className="flex items-center gap-1 rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-medium text-emerald-200 ring-1 ring-emerald-400/30 hover:bg-emerald-500/30 disabled:opacity-40"
            title="Extract AI response from active tab / Chrome CDP and stage edits into Monaco Diff"
          >
            <Download className="h-3 w-3" />
            <span>Capture &amp; Stage</span>
          </button>
        </div>
      </div>

      {/* Prompt Input */}
      <div className="flex items-end gap-2">
        <textarea
          rows={2}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault()
              void handleSubmit()
            }
          }}
          placeholder="Type prompt to inject into active AI tab or Chrome CDP (Ctrl+Enter to inject)..."
          className="min-h-[46px] flex-1 resize-none rounded-lg border border-forge-border bg-forge-bg px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-400/50 focus:outline-none"
        />
        <button
          type="button"
          disabled={busy || !activeTargetLabel}
          onClick={() => void handleSubmit()}
          className="flex h-[46px] shrink-0 items-center gap-1.5 rounded-lg bg-indigo-500/25 px-3 text-xs font-medium text-indigo-100 ring-1 ring-indigo-400/35 hover:bg-indigo-500/35 disabled:opacity-40"
        >
          <Send className="h-3.5 w-3.5" />
          <span>{autoSend ? 'Send' : 'Inject'}</span>
        </button>
      </div>
    </div>
  )
}
