import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  Bot,
  Eraser,
  FileDiff,
  Loader2,
  Send,
  Settings2,
  Square,
  User,
  Wrench,
  Zap
} from 'lucide-react'
import type { ApiChatMessageDto } from '@shared/ipc'

export interface ApiChatDisplayItem {
  id: string
  role: ApiChatMessageDto['role']
  content: string
  meta?: string
  tools?: string[]
  staged?: string[]
  error?: string
}

interface ApiChatPaneProps {
  readyApiCount: number
  selectedFileCount: number
  hasWorkspace: boolean
  messages: ApiChatDisplayItem[]
  busy: boolean
  statusText: string
  streamingText: string
  errorText: string | null
  onSend: (opts: {
    promptText: string
    includeContext: boolean
    includeMemory: boolean
  }) => Promise<boolean>
  onAbort: () => void
  onClear: () => void
  onOpenProviders: () => void
}

export default function ApiChatPane({
  readyApiCount,
  selectedFileCount,
  hasWorkspace,
  messages,
  busy,
  statusText,
  streamingText,
  errorText,
  onSend,
  onAbort,
  onClear,
  onOpenProviders
}: ApiChatPaneProps) {
  const [prompt, setPrompt] = useState('')
  const [includeContext, setIncludeContext] = useState(true)
  const [includeMemory, setIncludeMemory] = useState(true)
  const endRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, streamingText, busy])

  const handleSubmit = async () => {
    if (busy) return
    if (!prompt.trim() && !(includeContext && selectedFileCount > 0)) return
    const ok = await onSend({
      promptText: prompt,
      includeContext,
      includeMemory
    })
    if (ok) setPrompt('')
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-forge-bg">
      {/* Header */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-forge-border bg-forge-panel/40 px-3 text-[11px]">
        <div className="flex items-center gap-2">
          <Zap className="h-3.5 w-3.5 text-amber-300" />
          <span className="font-medium text-slate-200">Free API Fallback Agent</span>
          <span
            className={`rounded px-1.5 py-0.5 font-mono text-[9px] ${
              readyApiCount > 0
                ? 'bg-emerald-500/15 text-emerald-300'
                : 'bg-amber-500/15 text-amber-300'
            }`}
          >
            {readyApiCount > 0 ? `${readyApiCount} provider(s) ready` : 'Not configured'}
          </span>
          {!hasWorkspace && (
            <span className="rounded bg-forge-elevated px-1.5 py-0.5 text-[9px] text-slate-400">
              No folder open (chat only)
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenProviders}
            className="flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-2 py-0.5 text-[10px] text-slate-200 hover:border-indigo-400/40"
          >
            <Settings2 className="h-3 w-3" />
            <span>Providers</span>
          </button>
          {messages.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={onClear}
              className="flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-2 py-0.5 text-[10px] text-slate-400 hover:text-slate-200 disabled:opacity-40"
              title="Clear API chat history"
            >
              <Eraser className="h-3 w-3" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {/* Messages */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {messages.length === 0 && !busy && (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <div className="mb-3 rounded-xl border border-dashed border-forge-border bg-forge-panel/60 p-3">
              <Zap className="h-5 w-5 text-amber-300" />
            </div>
            <p className="text-xs font-medium text-slate-200">
              Direct Free-API Fallback Rail (OmniRoute · OpenRouter · Gemini · Groq)
            </p>
            <p className="mt-1 max-w-md text-[11px] leading-relaxed text-slate-500">
              Uses the exact same Folder Jail, right-click file slices, Shared Memory, and
              Staging Diff safety queue — automatically falling back down your provider chain on
              429 or timeouts.
            </p>
            {readyApiCount === 0 && (
              <button
                type="button"
                onClick={onOpenProviders}
                className="mt-3 rounded-lg bg-indigo-500/20 px-3 py-1.5 text-xs font-medium text-indigo-100 ring-1 ring-indigo-400/35 hover:bg-indigo-500/30"
              >
                Configure Free API Provider
              </button>
            )}
          </div>
        )}

        {messages.map((m) => (
          <div
            key={m.id}
            className={`rounded-xl border p-3 text-xs ${
              m.role === 'user'
                ? 'border-indigo-400/25 bg-indigo-500/10 text-slate-100'
                : 'border-forge-border bg-forge-panel/70 text-slate-200'
            }`}
          >
            <div className="mb-1.5 flex items-center justify-between text-[10px] text-slate-400">
              <span className="flex items-center gap-1.5 font-medium">
                {m.role === 'user' ? (
                  <>
                    <User className="h-3 w-3 text-indigo-300" />
                    <span>You</span>
                  </>
                ) : (
                  <>
                    <Bot className="h-3 w-3 text-emerald-300" />
                    <span>{m.meta || 'API Agent'}</span>
                  </>
                )}
              </span>
            </div>

            {m.tools && m.tools.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {m.tools.map((t, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1 rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] text-indigo-200"
                  >
                    <Wrench className="h-2.5 w-2.5" />
                    <span>{t}</span>
                  </span>
                ))}
              </div>
            )}

            {m.staged && m.staged.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {m.staged.map((rel, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-200"
                  >
                    <FileDiff className="h-2.5 w-2.5" />
                    <span>Staged: {rel}</span>
                  </span>
                ))}
              </div>
            )}

            <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-slate-200">
              {m.content}
            </pre>

            {m.error && (
              <div className="mt-2 flex items-center gap-1.5 rounded bg-rose-500/15 px-2 py-1 text-[10px] text-rose-200">
                <AlertCircle className="h-3 w-3 shrink-0" />
                <span>{m.error}</span>
              </div>
            )}
          </div>
        ))}

        {busy && (
          <div className="rounded-xl border border-emerald-400/25 bg-emerald-500/5 p-3 text-xs text-slate-200">
            <div className="mb-1.5 flex items-center gap-2 text-[10px] text-emerald-300">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>{statusText || 'Running API fallback loop...'}</span>
            </div>
            {streamingText && (
              <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-slate-200">
                {streamingText}
              </pre>
            )}
          </div>
        )}

        {errorText && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-[11px] text-rose-200">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{errorText}</span>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Input Bar */}
      <div className="shrink-0 border-t border-forge-border bg-forge-panel/90 p-2.5">
        <div className="mb-1.5 flex items-center justify-between text-[10px] text-slate-400">
          <div className="flex items-center gap-3">
            <label className="flex cursor-pointer items-center gap-1">
              <input
                type="checkbox"
                checked={includeContext}
                onChange={(e) => setIncludeContext(e.target.checked)}
                className="accent-indigo-400"
              />
              <span>+ Files ({selectedFileCount})</span>
            </label>
            <label className="flex cursor-pointer items-center gap-1">
              <input
                type="checkbox"
                checked={includeMemory}
                onChange={(e) => setIncludeMemory(e.target.checked)}
                className="accent-indigo-400"
              />
              <span>+ Shared Memory</span>
            </label>
          </div>
          <span className="text-slate-500">Up to 4 read/search -&gt; stage steps</span>
        </div>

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
            placeholder="Ask the Free API Fallback Agent (reads files in jail & stages diffs)..."
            className="min-h-[46px] flex-1 resize-none rounded-lg border border-forge-border bg-forge-bg px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-400/50 focus:outline-none"
          />
          {busy ? (
            <button
              type="button"
              onClick={onAbort}
              className="flex h-[46px] shrink-0 items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/20 px-3 text-xs font-medium text-rose-100 hover:bg-rose-500/30"
            >
              <Square className="h-3.5 w-3.5" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={readyApiCount === 0}
              onClick={() => void handleSubmit()}
              className="flex h-[46px] shrink-0 items-center gap-1.5 rounded-lg bg-amber-500/20 px-3 text-xs font-medium text-amber-100 ring-1 ring-amber-400/35 hover:bg-amber-500/30 disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Run API</span>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
