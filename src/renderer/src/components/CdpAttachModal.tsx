import { useEffect, useState } from 'react'
import { Chrome, Link2, RefreshCw, Rocket, Unplug, X } from 'lucide-react'
import type { CdpTargetDto, SiteAdapterDto } from '@shared/ipc'

interface CdpAttachModalProps {
  adapters: SiteAdapterDto[]
  attachedTarget: { wsUrl: string; title: string; adapterId: string } | null
  onAttach: (target: CdpTargetDto, adapterId: string) => void
  onDetach: () => void
  onClose: () => void
}

export default function CdpAttachModal({
  adapters,
  attachedTarget,
  onAttach,
  onDetach,
  onClose
}: CdpAttachModalProps) {
  const [targets, setTargets] = useState<CdpTargetDto[]>([])
  const [selectedAdapterId, setSelectedAdapterId] = useState<string>('ai-studio')
  const [loading, setLoading] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)

  const refreshTargets = async () => {
    setLoading(true)
    setError(null)
    try {
      const list = await window.elixir.listCdpTargets(9222)
      setTargets(list)
    } catch {
      setTargets([])
      setError(
        'No Chrome CDP session found on port 9222 yet. Click "Launch Chrome (AI Studio)" below.'
      )
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void refreshTargets()
  }, [])

  const handleLaunch = async () => {
    setLoading(true)
    setError(null)
    try {
      const adapter = adapters.find((a) => a.id === selectedAdapterId)
      await window.elixir.launchCdpChrome(
        adapter?.url ?? 'https://aistudio.google.com/prompts/new_chat',
        9222
      )
      setTimeout(() => void refreshTargets(), 1200)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to launch Chrome.')
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-lg rounded-2xl border border-forge-border bg-forge-panel p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Chrome className="h-4 w-4 text-indigo-300" />
            <h2 className="text-sm font-semibold text-slate-100">
              Real Chrome CDP Bridge (Fixes Google Sign-In)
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

        <p className="mt-2 text-xs leading-relaxed text-slate-400">
          Google blocks embedded Electron sign-ins for AI Studio. Launch real Google Chrome with a
          dedicated persistent profile on port <span className="font-mono text-slate-200">9222</span>,
          sign in once, then attach any Chrome tab to ElixirForge.
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <select
            value={selectedAdapterId}
            onChange={(e) => setSelectedAdapterId(e.target.value)}
            className="rounded-lg border border-forge-border bg-forge-bg px-2.5 py-1.5 text-xs text-slate-200"
          >
            {adapters.map((a) => (
              <option key={a.id} value={a.id}>
                Adapter: {a.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={loading}
            onClick={() => void handleLaunch()}
            className="flex items-center gap-1.5 rounded-lg bg-indigo-500/25 px-3 py-1.5 text-xs font-medium text-indigo-100 ring-1 ring-indigo-400/35 hover:bg-indigo-500/35 disabled:opacity-40"
          >
            <Rocket className="h-3.5 w-3.5" />
            <span>Launch Chrome (AI Studio)</span>
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => void refreshTargets()}
            className="flex items-center gap-1 rounded-lg border border-forge-border bg-forge-elevated px-2.5 py-1.5 text-xs text-slate-200 hover:text-white disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          {attachedTarget && (
            <button
              type="button"
              onClick={onDetach}
              className="ml-auto flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/15 px-2.5 py-1.5 text-xs text-amber-200"
            >
              <Unplug className="h-3.5 w-3.5" />
              <span>Detach</span>
            </button>
          )}
        </div>

        {error && (
          <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
            {error}
          </div>
        )}

        <div className="mt-4 max-h-60 space-y-1.5 overflow-y-auto">
          {targets.length === 0 ? (
            <p className="py-4 text-center text-xs text-slate-500">
              No open Chrome CDP tabs detected.
            </p>
          ) : (
            targets.map((t) => {
              const isAttached = attachedTarget?.wsUrl === t.webSocketDebuggerUrl
              return (
                <div
                  key={t.id}
                  className={`flex items-center justify-between gap-3 rounded-lg border p-2.5 ${
                    isAttached
                      ? 'border-emerald-400/40 bg-emerald-500/10'
                      : 'border-forge-border bg-forge-bg/70'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-slate-200">{t.title}</p>
                    <p className="truncate font-mono text-[10px] text-slate-500">{t.url}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onAttach(t, selectedAdapterId)
                      onClose()
                    }}
                    className="flex shrink-0 items-center gap-1 rounded-md bg-indigo-500/20 px-2.5 py-1 text-[11px] font-medium text-indigo-200 ring-1 ring-indigo-400/30 hover:bg-indigo-500/30"
                  >
                    <Link2 className="h-3 w-3" />
                    <span>{isAttached ? 'Attached' : 'Attach'}</span>
                  </button>
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
