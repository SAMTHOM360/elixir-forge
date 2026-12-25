import { useCallback, useEffect, useState } from 'react'
import {
  ArrowLeftRight,
  Bot,
  Check,
  Chrome,
  Copy,
  RefreshCw,
  Send,
  Sparkles,
  X,
  Zap
} from 'lucide-react'
import type { BrowserTabDto } from '@shared/ipc'

interface HandoffModalProps {
  hasWorkspace: boolean
  tabs: BrowserTabDto[]
  activeTabId: string | null
  cdpTarget: { wsUrl: string; title: string; adapterId: string } | null
  fromSource: string | null
  readyApiCount: number
  onOpenProviders: () => void
  onSwitchAndInject: (opts: {
    target: { kind: 'tab'; tabId: string } | { kind: 'cdp' } | { kind: 'api' }
    toLabel: string
    briefText: string
    includeInstructions: boolean
    autoSend: boolean
  }) => Promise<void>
  onClose: () => void
}

export default function HandoffModal({
  hasWorkspace,
  tabs,
  activeTabId,
  cdpTarget,
  fromSource,
  readyApiCount,
  onOpenProviders,
  onSwitchAndInject,
  onClose
}: HandoffModalProps) {
  const defaultTab =
    tabs.find((t) => t.id !== activeTabId) ?? tabs[0] ?? null
  const [selectedChoice, setSelectedChoice] = useState<string>(() => {
    if (cdpTarget) return 'cdp'
    return defaultTab ? `tab:${defaultTab.id}` : ''
  })

  const [briefText, setBriefText] = useState<string>('')
  const [tokenEstimate, setTokenEstimate] = useState<number>(0)
  const [truncated, setTruncated] = useState<boolean>(false)
  const [loading, setLoading] = useState<boolean>(false)
  const [busy, setBusy] = useState<boolean>(false)
  const [compressing, setCompressing] = useState<boolean>(false)
  const [copied, setCopied] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)
  const [includeInstructions, setIncludeInstructions] = useState<boolean>(true)
  const [autoSend, setAutoSend] = useState<boolean>(false)

  const resolveChoiceLabel = useCallback(
    (choice: string): string => {
      if (choice === 'api') return 'API Fallback Router'
      if (choice === 'cdp' && cdpTarget) return `CDP: ${cdpTarget.title}`
      if (choice.startsWith('tab:')) {
        const id = choice.slice(4)
        return tabs.find((t) => t.id === id)?.label ?? id
      }
      return 'Next AI'
    },
    [cdpTarget, tabs]
  )

  const regenerateBrief = useCallback(async () => {
    if (!hasWorkspace) return
    setLoading(true)
    setError(null)
    try {
      const res = await window.elixir.buildHandoffBrief({
        fromSource: fromSource || undefined,
        toTarget: resolveChoiceLabel(selectedChoice),
        maxTokens: 750,
        includeResumeInstruction: true
      })
      setBriefText(res.markdown)
      setTokenEstimate(res.tokenEstimate)
      setTruncated(res.truncated)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to build Handoff Brief.')
    } finally {
      setLoading(false)
    }
  }, [fromSource, hasWorkspace, resolveChoiceLabel, selectedChoice])

  useEffect(() => {
    void regenerateBrief()
  }, [regenerateBrief])

  const handleCompressWithApi = async () => {
    if (!briefText.trim() || compressing) return
    setCompressing(true)
    setError(null)
    try {
      const res = await window.elixir.compressBriefWithApi(briefText, 450)
      if (!res.ok || !res.content.trim()) {
        setError(res.error || 'API compression failed.')
        return
      }
      setBriefText(res.content.trim())
      setTruncated(false)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'API compression failed.')
    } finally {
      setCompressing(false)
    }
  }

  const handleCopy = async () => {
    if (!briefText.trim()) return
    await navigator.clipboard.writeText(briefText)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const handleSwitch = async () => {
    if (!selectedChoice || !briefText.trim()) return
    setBusy(true)
    setError(null)
    try {
      const target =
        selectedChoice === 'api'
          ? ({ kind: 'api' } as const)
          : selectedChoice === 'cdp'
            ? ({ kind: 'cdp' } as const)
            : ({ kind: 'tab', tabId: selectedChoice.slice(4) } as const)
      await onSwitchAndInject({
        target,
        toLabel: resolveChoiceLabel(selectedChoice),
        briefText,
        includeInstructions,
        autoSend
      })
      onClose()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Handoff failed.')
    } finally {
      setBusy(false)
    }
  }

  const liveTokens = Math.ceil(briefText.length / 4)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-xl rounded-2xl border border-forge-border bg-forge-panel p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="h-4 w-4 text-indigo-300" />
            <h2 className="text-sm font-semibold text-slate-100">
              Cross-AI Handoff Brief
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-forge-elevated hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!hasWorkspace ? (
          <p className="mt-3 text-xs text-slate-400">
            Open a workspace folder first so ElixirForge can include your shared goal, changed
            files, and activity log.
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            {/* Destination Picker */}
            <div>
              <label className="block text-[11px] font-medium text-slate-400">
                Switch &amp; Inject Into Target
              </label>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {tabs.map((tab) => {
                  const val = `tab:${tab.id}`
                  const selected = selectedChoice === val
                  const isCurrent = !cdpTarget && tab.id === activeTabId
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setSelectedChoice(val)}
                      className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] transition ${
                        selected
                          ? 'border-indigo-400/60 bg-indigo-500/20 text-indigo-100'
                          : 'border-forge-border bg-forge-bg text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      <Bot className="h-3 w-3 text-indigo-300" />
                      <span>{tab.label}</span>
                      {isCurrent && (
                        <span className="text-[9px] text-slate-500">(current)</span>
                      )}
                    </button>
                  )
                })}
                {cdpTarget && (
                  <button
                    type="button"
                    onClick={() => setSelectedChoice('cdp')}
                    className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] transition ${
                      selectedChoice === 'cdp'
                        ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-100'
                        : 'border-forge-border bg-forge-bg text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <Chrome className="h-3 w-3 text-emerald-300" />
                    <span>CDP: {cdpTarget.title.slice(0, 22)}</span>
                  </button>
                )}
                {readyApiCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => setSelectedChoice('api')}
                    className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] transition ${
                      selectedChoice === 'api'
                        ? 'border-amber-400/70 bg-amber-500/20 text-amber-100'
                        : 'border-amber-500/30 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                    }`}
                    title="Switch to Free API Fallback Chat and inject Handoff Brief"
                  >
                    <Zap className="h-3 w-3 text-amber-300" />
                    <span>API Chat ({readyApiCount} ready)</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onClose()
                      onOpenProviders()
                    }}
                    className="flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-200 transition hover:bg-amber-500/20"
                    title="Configure OmniRoute / Gemini / OpenRouter / Groq fallback chain"
                  >
                    <Zap className="h-3 w-3 text-amber-300" />
                    <span>Setup API Fallback</span>
                  </button>
                )}
              </div>
            </div>

            {/* Brief Header + Token Badge */}
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-slate-400">Compact Brief Preview (Editable)</span>
              <div className="flex items-center gap-2">
                {truncated && (
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] text-amber-300">
                    Trimmed to budget
                  </span>
                )}
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                    liveTokens <= 800
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-amber-500/15 text-amber-300'
                  }`}
                >
                  ~{liveTokens || tokenEstimate} / 750 tok
                </span>
                <button
                  type="button"
                  disabled={compressing || readyApiCount === 0 || !briefText.trim()}
                  onClick={() => void handleCompressWithApi()}
                  className="flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-1.5 py-0.5 text-[10px] text-indigo-200 hover:border-indigo-400/40 disabled:opacity-40"
                  title={
                    readyApiCount > 0
                      ? 'Tighten this Handoff Brief using your configured free API router'
                      : 'Configure an API provider first'
                  }
                >
                  <Sparkles className={`h-2.5 w-2.5 ${compressing ? 'animate-pulse' : ''}`} />
                  <span>{compressing ? 'Tightening...' : 'Tighten (API)'}</span>
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void regenerateBrief()}
                  className="rounded p-1 text-slate-400 hover:bg-forge-elevated hover:text-slate-100"
                  title="Rebuild brief from latest Shared Memory"
                >
                  <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            <textarea
              rows={10}
              value={briefText}
              onChange={(e) => setBriefText(e.target.value)}
              className="w-full rounded-xl border border-forge-border bg-forge-bg p-3 font-mono text-[11px] leading-relaxed text-slate-200 focus:border-indigo-400/50 focus:outline-none"
            />

            {error && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-[11px] text-rose-200">
                {error}
              </div>
            )}

            {/* Options & Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-3 text-[11px] text-slate-400">
                <label className="flex cursor-pointer items-center gap-1">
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
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="flex items-center gap-1.5 rounded-lg border border-forge-border bg-forge-elevated px-3 py-1.5 text-xs text-slate-200 hover:text-white"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copied ? 'Copied!' : 'Copy Brief'}</span>
                </button>
                <button
                  type="button"
                  disabled={busy || !selectedChoice || !briefText.trim()}
                  onClick={() => void handleSwitch()}
                  className="flex items-center gap-1.5 rounded-lg bg-indigo-500/25 px-3 py-1.5 text-xs font-medium text-indigo-100 ring-1 ring-indigo-400/35 hover:bg-indigo-500/35 disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>{busy ? 'Switching...' : 'Switch & Inject Brief'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
