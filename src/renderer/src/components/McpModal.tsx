import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  FlaskConical,
  Loader2,
  Plug,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  XCircle
} from 'lucide-react'
import type {
  McpServerPublicDto,
  McpServerStatusDto,
  McpTestResultDto,
  McpTransportTypeDto,
  SaveMcpServerInputDto,
  SkillDescriptorDto
} from '@shared/ipc'

interface McpModalProps {
  onConnectedCountChanged: (count: number) => void
  onClose: () => void
}

interface FormState {
  id: string
  name: string
  transport: McpTransportTypeDto
  enabled: boolean
  command: string
  argsText: string
  envText: string
  url: string
  headersText: string
  requireApproval: boolean
  isEditingExisting: boolean
}

const EMPTY_FORM: FormState = {
  id: '',
  name: '',
  transport: 'stdio',
  enabled: true,
  command: 'npx',
  argsText: '',
  envText: '',
  url: '',
  headersText: '',
  requireApproval: true,
  isEditingExisting: false
}

function parseKvLines(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const eq = trimmed.indexOf('=')
    const colon = trimmed.indexOf(':')
    const sep = eq > 0 ? eq : colon
    if (sep <= 0) continue
    const k = trimmed.slice(0, sep).trim()
    const v = trimmed.slice(sep + 1).trim()
    if (k) out[k] = v
  }
  return out
}

export default function McpModal({ onConnectedCountChanged, onClose }: McpModalProps) {
  const [tab, setTab] = useState<'mcp' | 'skills'>('mcp')
  const [servers, setServers] = useState<McpServerPublicDto[]>([])
  const [statuses, setStatuses] = useState<McpServerStatusDto[]>([])
  const [skills, setSkills] = useState<SkillDescriptorDto[]>([])
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<McpTestResultDto | null>(null)

  const applyList = (res: { servers: McpServerPublicDto[]; statuses: McpServerStatusDto[] }) => {
    setServers(res.servers)
    setStatuses(res.statuses)
    onConnectedCountChanged(res.statuses.filter((s) => s.status === 'connected').length)
  }

  useEffect(() => {
    let mounted = true
    Promise.all([window.elixir.listMcpServers(), window.elixir.listSkills()])
      .then(([mcpRes, skillsRes]) => {
        if (!mounted) return
        applyList(mcpRes)
        setSkills(skillsRes)
      })
      .catch((err: unknown) => {
        if (mounted) setError(err instanceof Error ? err.message : 'Failed to load MCP/Skills.')
      })
    return () => {
      mounted = false
    }
  }, [])

  const buildPayload = (): SaveMcpServerInputDto => {
    const args = form.argsText
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean)
    return {
      id: form.id.trim().toLowerCase(),
      name: form.name.trim() || form.id.trim(),
      transport: form.transport,
      enabled: form.enabled,
      command: form.transport === 'stdio' ? form.command.trim() : undefined,
      args: form.transport === 'stdio' ? args : undefined,
      env: form.transport === 'stdio' && form.envText.trim() ? parseKvLines(form.envText) : undefined,
      url: form.transport !== 'stdio' ? form.url.trim() : undefined,
      headers:
        form.transport !== 'stdio' && form.headersText.trim()
          ? parseKvLines(form.headersText)
          : undefined,
      preserveSecrets: form.isEditingExisting,
      requireApproval: form.requireApproval
    }
  }

  const handleSave = async () => {
    setBusy(true)
    setError(null)
    setTestResult(null)
    try {
      const res = await window.elixir.saveMcpServer(buildPayload())
      applyList(res)
      setForm(EMPTY_FORM)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save MCP server.')
    } finally {
      setBusy(false)
    }
  }

  const handleTest = async (id?: string) => {
    setBusy(true)
    setError(null)
    setTestResult(null)
    try {
      const res = await window.elixir.testMcpServer(id ? { id } : { config: buildPayload() })
      setTestResult(res)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'MCP test failed.')
    } finally {
      setBusy(false)
    }
  }

  const handleToggle = async (id: string, enabled: boolean) => {
    setBusy(true)
    setError(null)
    try {
      applyList(await window.elixir.toggleMcpServer(id, enabled))
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to toggle MCP server.')
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (id: string) => {
    setBusy(true)
    setError(null)
    try {
      applyList(await window.elixir.deleteMcpServer(id))
      if (form.id === id) setForm(EMPTY_FORM)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete MCP server.')
    } finally {
      setBusy(false)
    }
  }

  const handleRefreshAll = async () => {
    setBusy(true)
    setError(null)
    try {
      const [mcpRes, skillsRes] = await Promise.all([
        window.elixir.refreshMcpServers(),
        window.elixir.listSkills()
      ])
      applyList(mcpRes)
      setSkills(skillsRes)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to refresh MCP servers.')
    } finally {
      setBusy(false)
    }
  }

  const statusById = new Map(statuses.map((s) => [s.id, s]))

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col rounded-2xl border border-forge-border bg-forge-panel shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-forge-border px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Plug className="h-4 w-4 text-cyan-300" />
            <h2 className="text-sm font-semibold text-slate-100">External MCP Servers &amp; Skills</h2>
            <span className="rounded bg-forge-elevated px-1.5 py-0.5 text-[10px] text-slate-400">
              userData/mcp.json
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRefreshAll()}
              className="flex items-center gap-1 rounded-md border border-forge-border bg-forge-elevated px-2 py-1 text-[11px] text-slate-200 hover:border-cyan-400/40 disabled:opacity-40"
            >
              <RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} />
              <span>Reconnect</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1 text-slate-400 hover:bg-forge-elevated hover:text-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-2 border-b border-forge-border px-5 py-2 text-xs">
          <button
            type="button"
            onClick={() => setTab('mcp')
            }
            className={`rounded-md px-2.5 py-1 font-medium transition ${
              tab === 'mcp'
                ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/35'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            MCP Servers ({servers.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('skills')}
            className={`flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
              tab === 'skills'
                ? 'bg-indigo-500/20 text-indigo-200 ring-1 ring-indigo-400/35'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sparkles className="h-3 w-3" />
            <span>Skills ({skills.length})</span>
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {error && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-200">
              {error}
            </div>
          )}

          {testResult && (
            <div
              className={`rounded-lg border px-3 py-2 ${
                testResult.ok
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
              }`}
            >
              <div className="flex items-center gap-1.5 font-medium">
                {testResult.ok ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <XCircle className="h-3.5 w-3.5" />
                )}
                <span>
                  {testResult.ok
                    ? `Connected — discovered ${testResult.toolCount} tool(s)`
                    : `Connection failed: ${testResult.error}`}
                </span>
              </div>
              {testResult.tools.length > 0 && (
                <p className="mt-1 font-mono text-[10px] opacity-85">
                  {testResult.tools.join(', ')}
                </p>
              )}
            </div>
          )}

          {tab === 'mcp' ? (
            <>
              {/* Configured Servers */}
              <div className="space-y-2">
                {servers.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-forge-border p-3 text-center text-slate-400">
                    No external MCP servers configured yet. Add a stdio or HTTP/SSE server below.
                  </p>
                ) : (
                  servers.map((srv) => {
                    const st = statusById.get(srv.id)
                    return (
                      <div
                        key={srv.id}
                        className="rounded-lg border border-forge-border bg-forge-bg/70 p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                st?.status === 'connected'
                                  ? 'bg-emerald-400'
                                  : st?.status === 'error'
                                    ? 'bg-rose-400'
                                    : 'bg-slate-500'
                              }`}
                            />
                            <span className="truncate font-semibold text-slate-100">{srv.name}</span>
                            <span className="rounded bg-forge-elevated px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                              {srv.id} · {srv.transport}
                            </span>
                            {srv.requireApproval && (
                              <span className="flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-200">
                                <ShieldCheck className="h-2.5 w-2.5" />
                                Approval
                              </span>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <label className="flex cursor-pointer items-center gap-1 text-[10px] text-slate-300">
                              <input
                                type="checkbox"
                                checked={srv.enabled}
                                disabled={busy}
                                onChange={(e) => void handleToggle(srv.id, e.target.checked)}
                                className="accent-cyan-400"
                              />
                              <span>On</span>
                            </label>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleTest(srv.id)}
                              className="rounded border border-forge-border bg-forge-elevated px-2 py-0.5 text-[10px] text-slate-200 hover:border-cyan-400/40"
                            >
                              Test
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setForm({
                                  id: srv.id,
                                  name: srv.name,
                                  transport: srv.transport,
                                  enabled: srv.enabled,
                                  command: srv.command ?? '',
                                  argsText: (srv.args ?? []).join(' '),
                                  envText: '',
                                  url: srv.url ?? '',
                                  headersText: '',
                                  requireApproval: srv.requireApproval,
                                  isEditingExisting: true
                                })
                              }
                              className="rounded border border-forge-border bg-forge-elevated px-2 py-0.5 text-[10px] text-slate-200 hover:border-indigo-400/40"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleDelete(srv.id)}
                              className="rounded p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                        <div className="mt-1 font-mono text-[10px] text-slate-400">
                          {srv.transport === 'stdio'
                            ? `${srv.command ?? ''} ${(srv.args ?? []).join(' ')}`
                            : srv.url}
                        </div>
                        {st?.status === 'connected' && st.tools.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {st.tools.slice(0, 12).map((t) => (
                              <span
                                key={t}
                                className="rounded bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300"
                              >
                                {t}
                              </span>
                            ))}
                            {st.tools.length > 12 && (
                              <span className="text-[10px] text-slate-400">
                                +{st.tools.length - 12} more
                              </span>
                            )}
                          </div>
                        )}
                        {st?.error && (
                          <p className="mt-1 text-[10px] text-rose-300">{st.error}</p>
                        )}
                      </div>
                    )
                  })
                )}
              </div>

              {/* Add / Edit Form */}
              <div className="rounded-xl border border-forge-border bg-forge-bg/50 p-3.5">
                <div className="mb-2.5 flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 font-semibold text-slate-200">
                    <Plus className="h-3.5 w-3.5 text-cyan-300" />
                    <span>{form.isEditingExisting ? `Edit Server: ${form.id}` : 'Add MCP Server'}</span>
                  </h3>
                  {form.isEditingExisting && (
                    <button
                      type="button"
                      onClick={() => setForm(EMPTY_FORM)}
                      className="text-[10px] text-slate-400 underline hover:text-slate-200"
                    >
                      Reset
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <input
                    type="text"
                    placeholder="id (e.g. chrome-devtools)"
                    value={form.id}
                    disabled={form.isEditingExisting}
                    onChange={(e) => setForm((f) => ({ ...f, id: e.target.value }))}
                    className="rounded-md border border-forge-border bg-forge-panel px-2.5 py-1.5 font-mono text-xs text-slate-100 disabled:opacity-50"
                  />
                  <input
                    type="text"
                    placeholder="Display name"
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    className="rounded-md border border-forge-border bg-forge-panel px-2.5 py-1.5 text-xs text-slate-100"
                  />
                  <select
                    value={form.transport}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, transport: e.target.value as McpTransportTypeDto }))
                    }
                    className="rounded-md border border-forge-border bg-forge-panel px-2.5 py-1.5 text-xs text-slate-100"
                  >
                    <option value="stdio">stdio (local command)</option>
                    <option value="http">http (Streamable HTTP)</option>
                    <option value="sse">sse (HTTP + SSE)</option>
                  </select>
                </div>

                {form.transport === 'stdio' ? (
                  <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <input
                      type="text"
                      placeholder="Command (e.g. npx, node, uvx)"
                      value={form.command}
                      onChange={(e) => setForm((f) => ({ ...f, command: e.target.value }))}
                      className="rounded-md border border-forge-border bg-forge-panel px-2.5 py-1.5 font-mono text-xs text-slate-100"
                    />
                    <input
                      type="text"
                      placeholder="Args (space-separated, e.g. -y @modelcontextprotocol/server-memory)"
                      value={form.argsText}
                      onChange={(e) => setForm((f) => ({ ...f, argsText: e.target.value }))}
                      className="rounded-md border border-forge-border bg-forge-panel px-2.5 py-1.5 font-mono text-xs text-slate-100"
                    />
                    <textarea
                      rows={2}
                      placeholder={
                        form.isEditingExisting
                          ? 'Env overrides (KEY=VAL per line; leave empty to keep existing)'
                          : 'Optional Env vars (KEY=VAL per line)'
                      }
                      value={form.envText}
                      onChange={(e) => setForm((f) => ({ ...f, envText: e.target.value }))}
                      className="rounded-md border border-forge-border bg-forge-panel px-2.5 py-1.5 font-mono text-[11px] text-slate-100 sm:col-span-2"
                    />
                  </div>
                ) : (
                  <div className="mt-2.5 space-y-2.5">
                    <input
                      type="text"
                      placeholder="https://example.com/mcp"
                      value={form.url}
                      onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
                      className="w-full rounded-md border border-forge-border bg-forge-panel px-2.5 py-1.5 font-mono text-xs text-slate-100"
                    />
                    <textarea
                      rows={2}
                      placeholder={
                        form.isEditingExisting
                          ? 'Headers override (Authorization: Bearer ...; leave empty to keep existing)'
                          : 'Optional Headers (Authorization: Bearer ... per line)'
                      }
                      value={form.headersText}
                      onChange={(e) => setForm((f) => ({ ...f, headersText: e.target.value }))}
                      className="w-full rounded-md border border-forge-border bg-forge-panel px-2.5 py-1.5 font-mono text-[11px] text-slate-100"
                    />
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-4 text-[11px] text-slate-300">
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={form.enabled}
                        onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))}
                        className="accent-cyan-400"
                      />
                      <span>Enabled</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={form.requireApproval}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, requireApproval: e.target.checked }))
                        }
                        className="accent-amber-400"
                      />
                      <span>Require approval for non-read-only tools</span>
                    </label>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy || !form.id.trim()}
                      onClick={() => void handleTest()}
                      className="flex items-center gap-1 rounded-md border border-forge-border bg-forge-elevated px-2.5 py-1 text-xs text-slate-200 hover:border-cyan-400/40 disabled:opacity-40"
                    >
                      {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <FlaskConical className="h-3 w-3" />}
                      <span>Test</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy || !form.id.trim()}
                      onClick={() => void handleSave()}
                      className="rounded-md bg-cyan-500/25 px-3 py-1 text-xs font-medium text-cyan-100 ring-1 ring-cyan-400/40 hover:bg-cyan-500/35 disabled:opacity-40"
                    >
                      Save &amp; Connect
                    </button>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-2">
              <p className="text-[11px] text-slate-400">
                ElixirForge scans workspace skills in{' '}
                <code className="text-slate-300">.agents/skills/*/SKILL.md</code> and{' '}
                <code className="text-slate-300">.codex/skills/*/SKILL.md</code> plus read-only
                built-in skills. Skills are listed compactly in init prompts and read on demand via{' '}
                <code className="text-slate-300">read_file</code>.
              </p>
              {skills.length === 0 ? (
                <p className="rounded-lg border border-dashed border-forge-border p-3 text-center text-slate-400">
                  No skills discovered.
                </p>
              ) : (
                skills.map((skill) => (
                  <div
                    key={`${skill.source}:${skill.name}`}
                    className="rounded-lg border border-forge-border bg-forge-bg/70 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100">{skill.name}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          skill.source === 'workspace'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-indigo-500/15 text-indigo-300'
                        }`}
                      >
                        {skill.source}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-300">{skill.description}</p>
                    <p className="mt-1 font-mono text-[10px] text-slate-500">
                      {skill.skillFilePath}
                    </p>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
