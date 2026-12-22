import { useCallback, useEffect, useState } from 'react'
import {
  ArrowLeftRight,
  Bot,
  ChevronDown,
  ChevronUp,
  FileCode2,
  GitCompareArrows,
  Plus,
  Sparkles,
  Terminal,
  X
} from 'lucide-react'
import type { AppInfo, WorkspaceFileResult, WorkspaceTreeResult } from '@shared/ipc'
import WorkspacePane from './components/WorkspacePane'

const PLACEHOLDER_TABS = [
  { id: 'ai-studio', label: 'AI Studio', badge: 'CDP' },
  { id: 'claude-1', label: 'Claude #1', badge: 'Free' },
  { id: 'qwen', label: 'Qwen', badge: 'Free' },
  { id: 'glm', label: 'GLM', badge: 'Free' }
]

export default function App() {
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const [activeTab, setActiveTab] = useState<string>('claude-1')
  const [terminalOpen, setTerminalOpen] = useState<boolean>(false)

  const [workspace, setWorkspace] = useState<WorkspaceTreeResult | null>(null)
  const [wsLoading, setWsLoading] = useState<boolean>(false)
  const [wsError, setWsError] = useState<string | null>(null)
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set())
  const [previewFile, setPreviewFile] = useState<WorkspaceFileResult | null>(null)
  const [statusNotice, setStatusNotice] = useState<string | null>(null)

  useEffect(() => {
    let mounted = true
    window.elixir
      .getAppInfo()
      .then((info) => {
        if (mounted) setAppInfo(info)
      })
      .catch(() => {
        // Keep shell usable even if running outside Electron during UI checks
      })
    return () => {
      mounted = false
    }
  }, [])

  const showNotice = useCallback((msg: string) => {
    setStatusNotice(msg)
    setTimeout(() => {
      setStatusNotice((curr) => (curr === msg ? null : curr))
    }, 2800)
  }, [])

  const refreshTree = useCallback(async () => {
    setWsLoading(true)
    setWsError(null)
    try {
      const tree = await window.elixir.listTree()
      setWorkspace(tree)
    } catch (err: unknown) {
      setWsError(err instanceof Error ? err.message : 'Failed to read workspace folder.')
    } finally {
      setWsLoading(false)
    }
  }, [])

  const handleOpenFolder = useCallback(async () => {
    setWsLoading(true)
    setWsError(null)
    try {
      const picked = await window.elixir.pickFolder()
      if (!picked) return
      setSelectedPaths(new Set())
      setPreviewFile(null)
      const tree = await window.elixir.listTree()
      setWorkspace(tree)
      showNotice(`Jailed to ${picked.name}`)
    } catch (err: unknown) {
      setWsError(err instanceof Error ? err.message : 'Failed to open workspace folder.')
    } finally {
      setWsLoading(false)
    }
  }, [showNotice])

  const handleToggleSelect = useCallback((relPath: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev)
      if (next.has(relPath)) next.delete(relPath)
      else next.add(relPath)
      return next
    })
  }, [])

  const handleCopyContext = useCallback(async () => {
    const paths = Array.from(selectedPaths)
    if (paths.length === 0) return
    try {
      const bundle = await window.elixir.buildContext(paths)
      await navigator.clipboard.writeText(bundle.markdown)
      const skipMsg =
        bundle.skippedFiles.length > 0 ? ` (${bundle.skippedFiles.length} skipped)` : ''
      showNotice(`Copied ${bundle.includedFiles.length} files (~${bundle.totalTokens} tok)${skipMsg}`)
    } catch (err: unknown) {
      setWsError(err instanceof Error ? err.message : 'Failed to build context bundle.')
    }
  }, [selectedPaths, showNotice])

  const handlePreviewFile = useCallback(async (relPath: string) => {
    setWsError(null)
    try {
      const file = await window.elixir.readFile(relPath)
      setPreviewFile(file)
    } catch (err: unknown) {
      setWsError(err instanceof Error ? err.message : `Cannot preview ${relPath}`)
    }
  }, [])

  return (
    <div className="flex h-full w-full flex-col bg-forge-bg text-slate-200">
      {/* Top Header Bar */}
      <header className="flex h-11 shrink-0 items-center justify-between border-b border-forge-border bg-forge-panel px-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-6 w-6 items-center justify-center rounded-md bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-400/30">
            <Sparkles className="h-3.5 w-3.5" />
          </div>
          <span className="text-sm font-semibold tracking-tight text-slate-100">ElixirForge</span>
          <span className="rounded bg-forge-elevated px-1.5 py-0.5 text-[10px] font-medium text-slate-400 ring-1 ring-forge-border">
            v{appInfo?.version ?? '0.1.0'}
          </span>
          {statusNotice && (
            <span className="ml-2 rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300 ring-1 ring-emerald-400/25">
              {statusNotice}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled
            className="flex items-center gap-1.5 rounded-md border border-forge-border bg-forge-elevated/70 px-2.5 py-1 text-xs text-slate-400"
            title="Handoff Engine arrives in Phase 3"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            <span>Handoff</span>
          </button>
          <button
            type="button"
            onClick={() => setTerminalOpen((prev) => !prev)}
            className="flex items-center gap-1.5 rounded-md border border-forge-border bg-forge-elevated px-2.5 py-1 text-xs text-slate-200 transition hover:border-indigo-400/40 hover:text-white"
          >
            <Terminal className="h-3.5 w-3.5" />
            <span>Terminal</span>
            {terminalOpen ? (
              <ChevronDown className="h-3 w-3 text-slate-400" />
            ) : (
              <ChevronUp className="h-3 w-3 text-slate-400" />
            )}
          </button>
        </div>
      </header>

      {/* 3-Pane Workspace */}
      <div className="flex min-h-0 flex-1">
        {/* Left Panel: Jailed Workspace Tree & Context Picker */}
        <WorkspacePane
          workspace={workspace}
          loading={wsLoading}
          error={wsError}
          selectedPaths={selectedPaths}
          onOpenFolder={() => void handleOpenFolder()}
          onRefresh={() => void refreshTree()}
          onToggleSelect={handleToggleSelect}
          onClearSelection={() => setSelectedPaths(new Set())}
          onCopyContext={() => handleCopyContext()}
          onPreviewFile={(rel) => void handlePreviewFile(rel)}
        />

        {/* Center Panel: Multi-Account Web-AI Tabs */}
        <main className="flex min-w-0 flex-1 flex-col bg-forge-bg">
          <div className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-forge-border bg-forge-panel/60 px-2">
            {PLACEHOLDER_TABS.map((tab) => {
              const active = tab.id === activeTab
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex shrink-0 items-center gap-1.5 rounded-t-md px-2.5 py-1 text-xs transition ${
                    active
                      ? 'bg-forge-bg text-slate-100 ring-1 ring-forge-border'
                      : 'text-slate-400 hover:bg-forge-elevated/60 hover:text-slate-200'
                  }`}
                >
                  <Bot className="h-3.5 w-3.5 text-indigo-300" />
                  <span>{tab.label}</span>
                  <span className="rounded bg-forge-elevated px-1 py-0.2 text-[9px] text-slate-400">
                    {tab.badge}
                  </span>
                </button>
              )
            })}
            <button
              type="button"
              disabled
              className="ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-500"
              title="Custom site adapters arrive in Phase 2"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          {previewFile ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex h-8 shrink-0 items-center justify-between border-b border-forge-border bg-forge-panel/40 px-3 text-[11px]">
                <div className="flex min-w-0 items-center gap-2">
                  <FileCode2 className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
                  <span className="truncate font-mono text-slate-200">{previewFile.relPath}</span>
                  <span className="rounded bg-forge-elevated px-1.5 py-0.5 font-mono text-[9px] text-slate-400">
                    {previewFile.eol.toUpperCase()}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500">
                    ~{previewFile.tokenEstimate} tok
                  </span>
                  {previewFile.sensitive && (
                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] text-amber-300">
                      Sensitive
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewFile(null)}
                  className="rounded p-1 text-slate-400 hover:bg-forge-elevated hover:text-slate-100"
                  title="Close preview"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <pre className="min-h-0 flex-1 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-slate-300">
                {previewFile.content}
              </pre>
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <div className="max-w-md rounded-2xl border border-forge-border bg-forge-panel/80 p-6 shadow-xl">
                <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-400/25">
                  <Bot className="h-5 w-5" />
                </div>
                <h1 className="text-base font-semibold text-slate-100">
                  Chunk 1.2 Folder Jail Ready
                </h1>
                <p className="mt-2 text-xs leading-relaxed text-slate-400">
                  Click <span className="font-medium text-indigo-300">Open Folder</span> on the left
                  to load a jailed file tree, check files to copy context, or click any file to
                  inspect its content and detected line endings.
                </p>
                <div className="mt-4 grid grid-cols-2 gap-2 text-left text-[11px]">
                  <div className="rounded-lg border border-forge-border bg-forge-bg/70 p-2.5">
                    <div className="text-slate-500">Next</div>
                    <div className="mt-0.5 font-medium text-slate-200">Chunk 1.3 Staging Diff</div>
                  </div>
                  <div className="rounded-lg border border-forge-border bg-forge-bg/70 p-2.5">
                    <div className="text-slate-500">Phase 2</div>
                    <div className="mt-0.5 font-medium text-slate-200">Live Web-AI Tabs</div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </main>

        {/* Right Panel: Pre-Change Diff Queue */}
        <section className="flex w-80 shrink-0 flex-col border-l border-forge-border bg-forge-panel">
          <div className="flex h-9 items-center justify-between border-b border-forge-border px-3">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              <GitCompareArrows className="h-3.5 w-3.5" />
              <span>Staging Diff</span>
            </div>
            <span className="rounded bg-forge-elevated px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
              0 pending
            </span>
          </div>

          <div className="flex flex-1 flex-col items-center justify-center p-5 text-center">
            <div className="mb-3 rounded-xl border border-dashed border-forge-border bg-forge-bg/60 p-3">
              <GitCompareArrows className="h-5 w-5 text-slate-500" />
            </div>
            <p className="text-xs font-medium text-slate-300">Zero pending changes</p>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
              AI-proposed edits will queue here for Monaco side-by-side review before touching disk.
            </p>
          </div>
        </section>
      </div>

      {/* Collapsible Bottom Terminal Drawer */}
      {terminalOpen && (
        <div className="flex h-44 shrink-0 flex-col border-t border-forge-border bg-[#090c11]">
          <div className="flex h-7 items-center justify-between border-b border-forge-border px-3 text-[11px] text-slate-400">
            <span>Terminal Drawer (placeholder — xterm.js + CommandGuard planned)</span>
            <button
              type="button"
              onClick={() => setTerminalOpen(false)}
              className="text-slate-500 hover:text-slate-200"
            >
              Hide
            </button>
          </div>
          <div className="flex-1 p-3 font-mono text-[11px] text-slate-500">
            $ ready for Section 07 integration...
          </div>
        </div>
      )}

      {/* Status Bar */}
      <footer className="flex h-6 shrink-0 items-center justify-between border-t border-forge-border bg-forge-panel px-3 text-[10px] text-slate-400">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1 text-emerald-400">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            IPC Secure
          </span>
          <span>Mode: Free-Tier First</span>
          {workspace && (
            <span className="text-slate-500">Root: {workspace.rootName}</span>
          )}
        </div>
        <div className="flex items-center gap-3 font-mono">
          <span>
            {appInfo ? `${appInfo.platform}/${appInfo.arch}` : 'detecting...'}
          </span>
          <span>{appInfo ? `Electron ${appInfo.electron}` : ''}</span>
          <span>{appInfo ? `Node ${appInfo.node}` : ''}</span>
        </div>
      </footer>
    </div>
  )
}
