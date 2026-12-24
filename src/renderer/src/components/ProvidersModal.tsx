import { useCallback, useEffect, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  KeyRound,
  Loader2,
  Play,
  Plus,
  ShieldCheck,
  Trash2,
  X,
  Zap
} from 'lucide-react'
import type {
  ProviderPresetDto,
  ProviderPresetIdDto,
  ProviderPublicDto
} from '@shared/ipc'

interface ProvidersModalProps {
  onProvidersChanged?: (readyCount: number) => void
  onClose: () => void
}

interface FormState {
  id?: string
  name: string
  preset: ProviderPresetIdDto
  baseUrl: string
  model: string
  apiKey: string
  clearApiKey: boolean
  enabled: boolean
  priority: number
  requiresKey: boolean
}

function emptyForm(preset: ProviderPresetDto, nextPriority: number): FormState {
  return {
    name: preset.label,
    preset: preset.id,
    baseUrl: preset.baseUrl,
    model: preset.defaultModel,
    apiKey: '',
    clearApiKey: false,
    enabled: true,
    priority: nextPriority,
    requiresKey: preset.requiresKey
  }
}

export default function ProvidersModal({ onProvidersChanged, onClose }: ProvidersModalProps) {
  const [providers, setProviders] = useState<ProviderPublicDto[]>([])
  const [presets, setPresets] = useState<ProviderPresetDto[]>([])
  const [encrypted, setEncrypted] = useState<boolean>(false)
  const [loading, setLoading] = useState<boolean>(true)
  const [busy, setBusy] = useState<boolean>(false)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<FormState | null>(null)
  const [fetchingModels, setFetchingModels] = useState<boolean>(false)
  const [fetchedModels, setFetchedModels] = useState<string[]>([])

  const applyList = useCallback(
    (res: { providers: ProviderPublicDto[]; presets: ProviderPresetDto[]; encryptionAvailable: boolean }) => {
      setProviders(res.providers)
      setPresets(res.presets)
      setEncrypted(res.encryptionAvailable)
      const readyCount = res.providers.filter(
        (p) => p.enabled && p.baseUrl.trim() && p.model.trim() && (!p.requiresKey || p.hasApiKey)
      ).length
      onProvidersChanged?.(readyCount)
    },
    [onProvidersChanged]
  )

  const loadProviders = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await window.elixir.listProviders()
      applyList(res)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load API providers.')
    } finally {
      setLoading(false)
    }
  }, [applyList])

  useEffect(() => {
    void loadProviders()
  }, [loadProviders])

  const handleSave = async () => {
    if (!editing) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await window.elixir.saveProvider({
        id: editing.id,
        name: editing.name,
        preset: editing.preset,
        baseUrl: editing.baseUrl,
        model: editing.model,
        apiKey: editing.apiKey || undefined,
        clearApiKey: editing.clearApiKey,
        enabled: editing.enabled,
        priority: editing.priority,
        requiresKey: editing.requiresKey
      })
      applyList(res)
      setEditing(null)
      setFetchedModels([])
      setNotice('Provider saved.')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save provider.')
    } finally {
      setBusy(false)
    }
  }

  const handleToggleEnabled = async (p: ProviderPublicDto) => {
    setBusy(true)
    setError(null)
    try {
      const res = await window.elixir.saveProvider({
        id: p.id,
        name: p.name,
        preset: p.preset,
        baseUrl: p.baseUrl,
        model: p.model,
        enabled: !p.enabled,
        priority: p.priority,
        timeoutMs: p.timeoutMs,
        requiresKey: p.requiresKey
      })
      applyList(res)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update provider.')
    } finally {
      setBusy(false)
    }
  }

  const handleMove = async (idx: number, dir: -1 | 1) => {
    const swapIdx = idx + dir
    if (swapIdx < 0 || swapIdx >= providers.length) return
    const a = providers[idx]
    const b = providers[swapIdx]
    setBusy(true)
    setError(null)
    try {
      await window.elixir.saveProvider({
        id: a.id,
        name: a.name,
        preset: a.preset,
        baseUrl: a.baseUrl,
        model: a.model,
        enabled: a.enabled,
        priority: b.priority,
        timeoutMs: a.timeoutMs,
        requiresKey: a.requiresKey
      })
      const res = await window.elixir.saveProvider({
        id: b.id,
        name: b.name,
        preset: b.preset,
        baseUrl: b.baseUrl,
        model: b.model,
        enabled: b.enabled,
        priority: a.priority,
        timeoutMs: b.timeoutMs,
        requiresKey: b.requiresKey
      })
      applyList(res)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to reorder providers.')
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (id: string) => {
    setBusy(true)
    setError(null)
    try {
      const res = await window.elixir.deleteProvider(id)
      applyList(res)
      setNotice('Provider removed.')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete provider.')
    } finally {
      setBusy(false)
    }
  }

  const handleFetchModels = async () => {
    if (!editing || !editing.baseUrl.trim()) return
    setFetchingModels(true)
    setError(null)
    try {
      const res = await window.elixir.listProviderModels({
        id: editing.id,
        baseUrl: editing.baseUrl,
        apiKey: editing.apiKey || undefined
      })
      if (!res.ok) {
        setError(res.error || 'Could not fetch models.')
        return
      }
      const sorted = [...res.models].sort((a, b) => {
        const aFree = a.includes(':free') || a === 'openrouter/free' ? 0 : 1
        const bFree = b.includes(':free') || b === 'openrouter/free' ? 0 : 1
        return aFree - bFree || a.localeCompare(b)
      })
      setFetchedModels(sorted)
      if (sorted.length === 0) setNotice('Endpoint responded, but returned 0 models.')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to fetch models.')
    } finally {
      setFetchingModels(false)
    }
  }

  const handleTest = async (p: ProviderPublicDto) => {
    setTestingId(p.id)
    setError(null)
    setNotice(null)
    try {
      const res = await window.elixir.testProvider(p.id)
      await loadProviders()
      if (res.ok) {
        const ms = res.attempts[0]?.latencyMs ?? 0
        setNotice(`${p.name} responded OK (${ms}ms): "${res.content.trim().slice(0, 40)}"`)
      } else {
        setError(`${p.name}: ${res.error || 'Test failed'}`)
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Test request failed.')
    } finally {
      setTestingId(null)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col rounded-2xl border border-forge-border bg-forge-panel p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Zap className="h-4 w-4 text-amber-300" />
            <h2 className="text-sm font-semibold text-slate-100">
              Free API Router &amp; Fallback Chain
            </h2>
            <span className="flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
              <ShieldCheck className="h-3 w-3" />
              {encrypted ? 'safeStorage encrypted' : 'local userData (0600)'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-forge-elevated hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
          Keys are stored only in app <span className="font-mono text-slate-300">userData</span>{' '}
          (never inside your workspace repo). On <span className="font-mono text-slate-200">429</span>,
          quota, timeout, or <span className="font-mono text-slate-200">5xx</span> errors, requests
          automatically fall back down this priority list.
        </p>

        {error && (
          <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-[11px] text-rose-200">
            {error}
          </div>
        )}
        {notice && (
          <div className="mt-3 flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2 text-[11px] text-emerald-200">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        <div className="mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
          {loading ? (
            <div className="flex items-center justify-center py-8 text-xs text-slate-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Loading providers...
            </div>
          ) : (
            providers.map((p, idx) => (
              <div
                key={p.id}
                className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 ${
                  p.enabled
                    ? 'border-forge-border bg-forge-bg/80'
                    : 'border-forge-border/60 bg-forge-bg/40 opacity-70'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-forge-elevated px-1.5 py-0.5 font-mono text-[9px] text-slate-400">
                      #{idx + 1}
                    </span>
                    <span className="text-xs font-medium text-slate-100">{p.name}</span>
                    <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[9px] text-indigo-300">
                      {p.model}
                    </span>
                    {p.hasApiKey ? (
                      <span className="flex items-center gap-0.5 rounded bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[9px] text-emerald-300">
                        <KeyRound className="h-2.5 w-2.5" />
                        {p.apiKeyPreview}
                      </span>
                    ) : p.requiresKey ? (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] text-amber-300">
                        API key needed
                      </span>
                    ) : (
                      <span className="rounded bg-forge-elevated px-1.5 py-0.5 text-[9px] text-slate-400">
                        No key needed
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[10px] text-slate-500">
                    <span className="truncate">{p.baseUrl}</span>
                    {p.usage && (
                      <span className="text-slate-400">
                        {p.usage.requests} req · {p.usage.rateLimits} 429 · {p.usage.totalTokens} tok
                      </span>
                    )}
                  </div>
                  {p.usage?.lastError && (
                    <p className="mt-0.5 truncate text-[10px] text-rose-300/90">
                      Last error: {p.usage.lastError}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={busy || idx === 0}
                    onClick={() => void handleMove(idx, -1)}
                    className="rounded p-1 text-slate-400 hover:bg-forge-elevated hover:text-slate-100 disabled:opacity-30"
                    title="Move up"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={busy || idx === providers.length - 1}
                    onClick={() => void handleMove(idx, 1)}
                    className="rounded p-1 text-slate-400 hover:bg-forge-elevated hover:text-slate-100 disabled:opacity-30"
                    title="Move down"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={busy || testingId === p.id}
                    onClick={() => void handleTest(p)}
                    className="flex items-center gap-1 rounded-md border border-forge-border bg-forge-elevated px-2 py-1 text-[10px] text-slate-200 hover:border-indigo-400/40 disabled:opacity-40"
                    title="Send test ping"
                  >
                    {testingId === p.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Play className="h-3 w-3" />
                    )}
                    <span>Test</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleToggleEnabled(p)}
                    className={`rounded-md px-2 py-1 text-[10px] font-medium ${
                      p.enabled
                        ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/30'
                        : 'border border-forge-border bg-forge-elevated text-slate-400'
                    }`}
                  >
                    {p.enabled ? 'On' : 'Off'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setFetchedModels([])
                      setEditing({
                        id: p.id,
                        name: p.name,
                        preset: p.preset,
                        baseUrl: p.baseUrl,
                        model: p.model,
                        apiKey: '',
                        clearApiKey: false,
                        enabled: p.enabled,
                        priority: p.priority,
                        requiresKey: p.requiresKey
                      })
                    }}
                    className="rounded-md border border-forge-border bg-forge-elevated px-2 py-1 text-[10px] text-slate-300 hover:text-white"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDelete(p.id)}
                    className="rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
                    title="Delete provider"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Add / Edit Drawer */}
        {editing ? (
          <div className="mt-3 space-y-2 rounded-xl border border-indigo-400/30 bg-forge-bg p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-indigo-200">
                {editing.id ? 'Edit Provider' : 'Add Provider'}
              </span>
              <div className="flex flex-wrap gap-1">
                {presets.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      setEditing((prev) =>
                        prev
                          ? {
                              ...prev,
                              preset: preset.id,
                              name: prev.id ? prev.name : preset.label,
                              baseUrl: preset.baseUrl || prev.baseUrl,
                              model: preset.defaultModel || prev.model,
                              requiresKey: preset.requiresKey
                            }
                          : emptyForm(preset, providers.length + 1)
                      )
                    }
                    className={`rounded px-1.5 py-0.5 text-[10px] ${
                      editing.preset === preset.id
                        ? 'bg-indigo-500/25 text-indigo-100 ring-1 ring-indigo-400/40'
                        : 'bg-forge-elevated text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {preset.label.split(' ')[0]}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <label className="space-y-1">
                <span className="text-slate-400">Name</span>
                <input
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  className="w-full rounded border border-forge-border bg-forge-panel px-2 py-1 text-slate-100 focus:border-indigo-400/50 focus:outline-none"
                />
              </label>
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Model</span>
                  <button
                    type="button"
                    disabled={fetchingModels || !editing.baseUrl.trim()}
                    onClick={() => void handleFetchModels()}
                    className="text-[10px] text-indigo-300 hover:text-indigo-200 disabled:opacity-40"
                  >
                    {fetchingModels ? 'Fetching...' : 'Fetch Models'}
                  </button>
                </div>
                <input
                  value={editing.model}
                  onChange={(e) => setEditing({ ...editing, model: e.target.value })}
                  placeholder="gemini-2.5-flash"
                  className="w-full rounded border border-forge-border bg-forge-panel px-2 py-1 font-mono text-slate-100 focus:border-indigo-400/50 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <label className="space-y-1">
                <span className="text-slate-400">OpenAI-Compatible Base URL</span>
                <input
                  value={editing.baseUrl}
                  onChange={(e) => setEditing({ ...editing, baseUrl: e.target.value })}
                  placeholder="http://localhost:20128/v1"
                  className="w-full rounded border border-forge-border bg-forge-panel px-2 py-1 font-mono text-slate-100 focus:border-indigo-400/50 focus:outline-none"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">
                  API Key {editing.id ? '(blank keeps saved key)' : ''}
                </span>
                <input
                  type="password"
                  value={editing.apiKey}
                  onChange={(e) =>
                    setEditing({ ...editing, apiKey: e.target.value, clearApiKey: false })
                  }
                  placeholder={editing.requiresKey ? 'sk-...' : 'Optional'}
                  className="w-full rounded border border-forge-border bg-forge-panel px-2 py-1 font-mono text-slate-100 focus:border-indigo-400/50 focus:outline-none"
                />
              </label>
            </div>

            {fetchedModels.length > 0 && (
              <div className="max-h-24 overflow-y-auto rounded border border-forge-border bg-forge-panel p-1.5">
                <div className="mb-1 text-[10px] text-slate-400">
                  Available models ({fetchedModels.length} — click to select):
                </div>
                <div className="flex flex-wrap gap-1">
                  {fetchedModels.slice(0, 40).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setEditing({ ...editing, model: m })}
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                        editing.model === m
                          ? 'bg-indigo-500/30 text-indigo-100 ring-1 ring-indigo-400/40'
                          : 'bg-forge-elevated text-slate-300 hover:text-white'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <div className="flex items-center gap-3 text-[11px] text-slate-400">
                <label className="flex cursor-pointer items-center gap-1">
                  <input
                    type="checkbox"
                    checked={editing.requiresKey}
                    onChange={(e) => setEditing({ ...editing, requiresKey: e.target.checked })}
                    className="accent-indigo-400"
                  />
                  <span>Requires key</span>
                </label>
                {editing.id && (
                  <label className="flex cursor-pointer items-center gap-1">
                    <input
                      type="checkbox"
                      checked={editing.clearApiKey}
                      onChange={(e) => setEditing({ ...editing, clearApiKey: e.target.checked })}
                      className="accent-rose-400"
                    />
                    <span>Clear saved key</span>
                  </label>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditing(null)
                    setFetchedModels([])
                  }}
                  className="rounded border border-forge-border bg-forge-elevated px-2.5 py-1 text-[11px] text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSave()}
                  className="rounded bg-indigo-500/25 px-3 py-1 text-[11px] font-medium text-indigo-100 ring-1 ring-indigo-400/35 hover:bg-indigo-500/35 disabled:opacity-40"
                >
                  Save Provider
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-3 flex items-center justify-between border-t border-forge-border pt-3">
            <button
              type="button"
              onClick={() => {
                const defaultPreset =
                  presets.find((p) => p.id === 'gemini') ?? presets[0]
                if (defaultPreset) {
                  setEditing(emptyForm(defaultPreset, providers.length + 1))
                }
              }}
              className="flex items-center gap-1.5 rounded-lg bg-indigo-500/20 px-3 py-1.5 text-xs font-medium text-indigo-100 ring-1 ring-indigo-400/30 hover:bg-indigo-500/30"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Provider</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-forge-border bg-forge-elevated px-3 py-1.5 text-xs text-slate-200 hover:text-white"
            >
              Done
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
