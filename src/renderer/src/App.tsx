import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  FileCode2,
  Sparkles,
  Terminal,
  X
} from 'lucide-react'
import type {
  AppInfo,
  BrowserTabDto,
  CheckpointSummaryDto,
  CreateCustomAdapterInputDto,
  PendingEditDto,
  SiteAdapterDto,
  WorkspaceFileResult,
  WorkspaceTreeResult
} from '@shared/ipc'
import NewTabModal from './components/NewTabModal'
import StagingPane from './components/StagingPane'
import WebTabsViewport, { WebTabStrip } from './components/WebTabsPane'
import WorkspacePane from './components/WorkspacePane'

const MonacoDiffPane = lazy(() => import('./components/MonacoDiffPane'))

export default function App() {
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const [terminalOpen, setTerminalOpen] = useState<boolean>(false)

  const [workspace, setWorkspace] = useState<WorkspaceTreeResult | null>(null)
  const [wsLoading, setWsLoading] = useState<boolean>(false)
  const [wsError, setWsError] = useState<string | null>(null)
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set())
  const [previewFile, setPreviewFile] = useState<WorkspaceFileResult | null>(null)
  const [statusNotice, setStatusNotice] = useState<string | null>(null)

  const [pendingEdits, setPendingEdits] = useState<PendingEditDto[]>([])
  const [checkpoints, setCheckpoints] = useState<CheckpointSummaryDto[]>([])
  const [activeEditId, setActiveEditId] = useState<string | null>(null)
  const [stagingBusy, setStagingBusy] = useState<boolean>(false)
  const [stagingError, setStagingError] = useState<string | null>(null)

  const [adapters, setAdapters] = useState<SiteAdapterDto[]>([])
  const [tabs, setTabs] = useState<BrowserTabDto[]>([])
  const [activeTabId, setActiveTabId] = useState<string | null>(null)
  const [newTabModalOpen, setNewTabModalOpen] = useState<boolean>(false)
  const [tabModalBusy, setTabModalBusy] = useState<boolean>(false)
  const [tabModalError, setTabModalError] = useState<string | null>(null)

  useEffect(() => {
    let mounted = true
    window.elixir
      .getAppInfo()
      .then((info) => {
        if (mounted) setAppInfo(info)
      })
      .catch(() => {})

    Promise.all([window.elixir.listAdapters(), window.elixir.listTabs()])
      .then(([adRes, tabSnap]) => {
        if (!mounted) return
        setAdapters(adRes.adapters)
        setTabs(tabSnap.tabs)
        setActiveTabId(tabSnap.activeTabId)
      })
      .catch(() => {})

    const unsub = window.elixir.onTabsStateChanged((snap) => {
      setTabs(snap.tabs)
      setActiveTabId(snap.activeTabId)
    })

    return () => {
      mounted = false
      unsub()
    }
  }, [])

  const showNotice = useCallback((msg: string) => {
    setStatusNotice(msg)
    setTimeout(() => {
      setStatusNotice((curr) => (curr === msg ? null : curr))
    }, 3000)
  }, [])

  const refreshStagingAndCheckpoints = useCallback(async () => {
    try {
      const [staged, cps] = await Promise.all([
        window.elixir.listStaged(),
        window.elixir.listCheckpoints()
      ])
      setPendingEdits(staged)
      setCheckpoints(cps)
      setActiveEditId((prev) => (prev && staged.some((e) => e.id === prev) ? prev : null))
    } catch (err: unknown) {
      setStagingError(err instanceof Error ? err.message : 'Failed to load staging state.')
    }
  }, [])

  const refreshTree = useCallback(async () => {
    setWsLoading(true)
    setWsError(null)
    try {
      const tree = await window.elixir.listTree()
      setWorkspace(tree)
      await refreshStagingAndCheckpoints()
    } catch (err: unknown) {
      setWsError(err instanceof Error ? err.message : 'Failed to read workspace folder.')
    } finally {
      setWsLoading(false)
    }
  }, [refreshStagingAndCheckpoints])

  const handleOpenFolder = useCallback(async () => {
    setWsLoading(true)
    setWsError(null)
    setStagingError(null)
    try {
      const picked = await window.elixir.pickFolder()
      if (!picked) return
      setSelectedPaths(new Set())
      setPreviewFile(null)
      setActiveEditId(null)
      const tree = await window.elixir.listTree()
      setWorkspace(tree)
      await refreshStagingAndCheckpoints()
      showNotice(`Jailed to ${picked.name}`)
    } catch (err: unknown) {
      setWsError(err instanceof Error ? err.message : 'Failed to open workspace folder.')
    } finally {
      setWsLoading(false)
    }
  }, [refreshStagingAndCheckpoints, showNotice])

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
      setActiveEditId(null)
      setPreviewFile(file)
    } catch (err: unknown) {
      setWsError(err instanceof Error ? err.message : `Cannot preview ${relPath}`)
    }
  }, [])

  const handleStageTestEdit = useCallback(async () => {
    setStagingBusy(true)
    setStagingError(null)
    try {
      let edit: PendingEditDto
      if (previewFile && !previewFile.sensitive) {
        const updated = `${previewFile.content}\n// [ElixirForge staging test] ${new Date().toISOString()}\n`
        edit = await window.elixir.stageEdit({
          relPath: previewFile.relPath,
          kind: 'modify',
          proposedContent: updated,
          source: 'test-sim',
          summary: 'Verify diff review and rollback'
        })
      } else {
        edit = await window.elixir.stageEdit({
          relPath: 'elixir-forge-staging-test.txt',
          kind: 'create',
          proposedContent: `Created via Staging Diff Queue\nTimestamp: ${new Date().toISOString()}\n`,
          source: 'test-sim',
          summary: 'Verify create staging and rollback'
        })
      }
      await refreshStagingAndCheckpoints()
      setActiveEditId(edit.id)
      showNotice(`Staged ${edit.kind}: ${edit.relPath}`)
    } catch (err: unknown) {
      setStagingError(err instanceof Error ? err.message : 'Failed to stage test edit.')
    } finally {
      setStagingBusy(false)
    }
  }, [previewFile, refreshStagingAndCheckpoints, showNotice])

  const handleAcceptIds = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return
      setStagingBusy(true)
      setStagingError(null)
      try {
        const result = await window.elixir.acceptStaged(ids)
        setPreviewFile(null)
        await refreshTree()
        showNotice(`Applied ${result.applied.length} edit(s) · checkpoint saved`)
      } catch (err: unknown) {
        setStagingError(err instanceof Error ? err.message : 'Failed to apply staged edit(s).')
        await refreshStagingAndCheckpoints()
      } finally {
        setStagingBusy(false)
      }
    },
    [refreshStagingAndCheckpoints, refreshTree, showNotice]
  )

  const handleReject = useCallback(
    async (id: string) => {
      setStagingBusy(true)
      setStagingError(null)
      try {
        await window.elixir.rejectStaged(id)
        await refreshStagingAndCheckpoints()
        showNotice('Rejected staged edit')
      } catch (err: unknown) {
        setStagingError(err instanceof Error ? err.message : 'Failed to reject edit.')
      } finally {
        setStagingBusy(false)
      }
    },
    [refreshStagingAndCheckpoints, showNotice]
  )

  const handleRejectAll = useCallback(async () => {
    setStagingBusy(true)
    setStagingError(null)
    try {
      const count = await window.elixir.rejectAllStaged()
      await refreshStagingAndCheckpoints()
      showNotice(`Rejected ${count} staged edit(s)`)
    } catch (err: unknown) {
      setStagingError(err instanceof Error ? err.message : 'Failed to reject edits.')
    } finally {
      setStagingBusy(false)
    }
  }, [refreshStagingAndCheckpoints, showNotice])

  const handleRestoreCheckpoint = useCallback(
    async (checkpointId: string) => {
      setStagingBusy(true)
      setStagingError(null)
      try {
        const res = await window.elixir.restoreCheckpoint(checkpointId)
        setPreviewFile(null)
        await refreshTree()
        showNotice(`Rolled back (${res.restored.length} restored, ${res.removed.length} removed)`)
      } catch (err: unknown) {
        setStagingError(err instanceof Error ? err.message : 'Rollback failed.')
      } finally {
        setStagingBusy(false)
      }
    },
    [refreshTree, showNotice]
  )

  const handleSelectTab = useCallback(async (tabId: string) => {
    setActiveEditId(null)
    setPreviewFile(null)
    const snap = await window.elixir.activateTab(tabId)
    setTabs(snap.tabs)
    setActiveTabId(snap.activeTabId)
  }, [])

  const handleHibernateTab = useCallback(
    async (tabId: string) => {
      const snap = await window.elixir.hibernateTab(tabId)
      setTabs(snap.tabs)
      setActiveTabId(snap.activeTabId)
      showNotice('Tab hibernated (session cookies kept)')
    },
    [showNotice]
  )

  const handleCloseTab = useCallback(async (tabId: string) => {
    const snap = await window.elixir.closeTab(tabId)
    setTabs(snap.tabs)
    setActiveTabId(snap.activeTabId)
  }, [])

  const handleCreateTab = useCallback(
    async (adapterId: string, label?: string) => {
      setTabModalBusy(true)
      setTabModalError(null)
      try {
        setActiveEditId(null)
        setPreviewFile(null)
        const snap = await window.elixir.createTab({ adapterId, label })
        setTabs(snap.tabs)
        setActiveTabId(snap.activeTabId)
        setNewTabModalOpen(false)
      } catch (err: unknown) {
        setTabModalError(err instanceof Error ? err.message : 'Failed to create tab.')
      } finally {
        setTabModalBusy(false)
      }
    },
    []
  )

  const handleCreateCustomSite = useCallback(
    async (input: CreateCustomAdapterInputDto, label?: string) => {
      setTabModalBusy(true)
      setTabModalError(null)
      try {
        const saved = await window.elixir.saveCustomAdapter(input)
        const adRes = await window.elixir.listAdapters()
        setAdapters(adRes.adapters)
        setActiveEditId(null)
        setPreviewFile(null)
        const snap = await window.elixir.createTab({ adapterId: saved.id, label })
        setTabs(snap.tabs)
        setActiveTabId(snap.activeTabId)
        setNewTabModalOpen(false)
        showNotice(`Added custom adapter: ${saved.name}`)
      } catch (err: unknown) {
        setTabModalError(err instanceof Error ? err.message : 'Failed to save custom site.')
      } finally {
        setTabModalBusy(false)
      }
    },
    [showNotice]
  )

  const activeEdit = activeEditId ? pendingEdits.find((e) => e.id === activeEditId) ?? null : null
  const showingOverlay = Boolean(activeEdit || previewFile || newTabModalOpen)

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

        {/* Center Panel: Live Isolated Web-AI Tabs / Monaco Diff / Preview */}
        <main className="flex min-w-0 flex-1 flex-col bg-forge-bg">
          <WebTabStrip
            tabs={tabs}
            activeTabId={activeTabId}
            showingOverlay={Boolean(activeEdit || previewFile)}
            onSelectTab={(id) => void handleSelectTab(id)}
            onHibernateTab={(id) => void handleHibernateTab(id)}
            onCloseTab={(id) => void handleCloseTab(id)}
            onOpenNewTabModal={() => {
              setTabModalError(null)
              setNewTabModalOpen(true)
            }}
          />

          {activeEdit ? (
            <Suspense
              fallback={
                <div className="flex flex-1 items-center justify-center bg-[#0b0e14] text-xs text-slate-400">
                  Loading Monaco Diff Editor...
                </div>
              }
            >
              <MonacoDiffPane
                edit={activeEdit}
                busy={stagingBusy}
                onAccept={(id) => void handleAcceptIds([id])}
                onReject={(id) => void handleReject(id)}
                onClose={() => setActiveEditId(null)}
              />
            </Suspense>
          ) : previewFile ? (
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
            <WebTabsViewport
              tabs={tabs}
              activeTabId={activeTabId}
              showWebViewport={!showingOverlay}
              onSelectTab={(id) => void handleSelectTab(id)}
              onHibernateTab={(id) => void handleHibernateTab(id)}
              onOpenNewTabModal={() => {
                setTabModalError(null)
                setNewTabModalOpen(true)
              }}
              onReload={(id) => void window.elixir.reloadTab(id)}
              onBack={(id) => void window.elixir.navBackTab(id)}
              onForward={(id) => void window.elixir.navForwardTab(id)}
              onOpenExternal={(id) => void window.elixir.openTabExternal(id)}
            />
          )}
        </main>

        <StagingPane
          hasWorkspace={Boolean(workspace)}
          pending={pendingEdits}
          checkpoints={checkpoints}
          activeEditId={activeEditId}
          busy={stagingBusy}
          error={stagingError}
          onSelectEdit={(id) => setActiveEditId(id)}
          onAccept={(id) => void handleAcceptIds([id])}
          onAcceptAll={() => void handleAcceptIds(pendingEdits.map((e) => e.id))}
          onReject={(id) => void handleReject(id)}
          onRejectAll={() => void handleRejectAll()}
          onRestoreCheckpoint={(id) => void handleRestoreCheckpoint(id)}
          onStageTestEdit={() => void handleStageTestEdit()}
        />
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
          {workspace && <span className="text-slate-500">Root: {workspace.rootName}</span>}
        </div>
        <div className="flex items-center gap-3 font-mono">
          <span>{appInfo ? `${appInfo.platform}/${appInfo.arch}` : 'detecting...'}</span>
          <span>{appInfo ? `Electron ${appInfo.electron}` : ''}</span>
          <span>{appInfo ? `Node ${appInfo.node}` : ''}</span>
        </div>
      </footer>

      {newTabModalOpen && (
        <NewTabModal
          adapters={adapters}
          busy={tabModalBusy}
          error={tabModalError}
          onCreateTab={handleCreateTab}
          onCreateCustomSite={handleCreateCustomSite}
          onClose={() => setNewTabModalOpen(false)}
        />
      )}
    </div>
  )
}
