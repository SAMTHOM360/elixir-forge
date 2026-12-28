import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Plug,
  Sparkles,
  Terminal,
  Zap
} from 'lucide-react'
import type {
  AppInfo,
  BridgeTarget,
  CdpTargetDto,
  TaskMetaPatchDto
} from '@shared/ipc'
import ApiChatPane from './components/ApiChatPane'
import BridgeComposer from './components/BridgeComposer'
import CdpAttachModal from './components/CdpAttachModal'
import CommandApprovalModal from './components/CommandApprovalModal'
import AboutModal from './components/AboutModal'
import FilePreviewPane from './components/FilePreviewPane'
import HandoffModal from './components/HandoffModal'
import McpModal from './components/McpModal'
import MenuBar from './components/MenuBar'
import NewTabModal from './components/NewTabModal'
import ProvidersModal from './components/ProvidersModal'
import SharedMemoryPanel from './components/SharedMemoryPanel'
import StagingPane from './components/StagingPane'
import TerminalPane from './components/TerminalPane'
import WebTabsViewport, { WebTabStrip } from './components/WebTabsPane'
import WorkspacePane from './components/WorkspacePane'
import { useApiAgentChat } from './hooks/useApiAgentChat'
import { useBridgeTabs } from './hooks/useBridgeTabs'
import { useTerminalAndApproval } from './hooks/useTerminalAndApproval'
import { useWorkspaceStaging } from './hooks/useWorkspaceStaging'
import { applyThemeToDocument, getThemeDefinition, loadSavedTheme, saveTheme, type ThemeId } from './themes'

const MonacoDiffPane = lazy(() => import('./components/MonacoDiffPane'))

export default function App() {
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const [statusNotice, setStatusNotice] = useState<string | null>(null)
  const [handoffModalOpen, setHandoffModalOpen] = useState<boolean>(false)
  const [providersModalOpen, setProvidersModalOpen] = useState<boolean>(false)
  const [mcpModalOpen, setMcpModalOpen] = useState<boolean>(false)
  const [aboutModalOpen, setAboutModalOpen] = useState<boolean>(false)
  const [menuOpen, setMenuOpen] = useState<boolean>(false)
  const [themeId, setThemeId] = useState<ThemeId>(() => loadSavedTheme())
  const [connectedMcpCount, setConnectedMcpCount] = useState<number>(0)

  const activeTheme = getThemeDefinition(themeId)

  useEffect(() => {
    const applied = applyThemeToDocument(themeId)
    saveTheme(themeId)
    void window.elixir.setTabBackground(applied.bgHex).catch(() => {})
  }, [themeId])

  const showNotice = useCallback((msg: string) => {
    setStatusNotice(msg)
    setTimeout(() => {
      setStatusNotice((curr) => (curr === msg ? null : curr))
    }, 3200)
  }, [])

  useEffect(() => {
    let mounted = true
    window.elixir
      .getAppInfo()
      .then((info) => {
        if (mounted) setAppInfo(info)
      })
      .catch(() => {})

    window.elixir
      .listMcpServers()
      .then((res) => {
        if (mounted) {
          setConnectedMcpCount(res.statuses.filter((s) => s.status === 'connected').length)
        }
      })
      .catch(() => {})

    return () => {
      mounted = false
    }
  }, [])

  const ws = useWorkspaceStaging({ showNotice })
  const api = useApiAgentChat({
    selectedRanges: ws.selectedRanges,
    showNotice,
    refreshStagingAndCheckpoints: ws.refreshStagingAndCheckpoints,
    refreshMemory: ws.refreshMemory
  })

  const aiResultHandlerRef = useRef<(markdown: string) => void>(() => {})
  const handleAiResultMarkdown = useCallback((markdown: string) => {
    aiResultHandlerRef.current(markdown)
  }, [])

  const term = useTerminalAndApproval({
    showNotice,
    onAiResultMarkdown: handleAiResultMarkdown
  })

  const { setActiveEditId, setPreviewFile } = ws
  const { setApiChatActive } = api

  const closeCenterOverlays = useCallback(() => {
    setActiveEditId(null)
    setPreviewFile(null)
  }, [setActiveEditId, setPreviewFile])

  const leaveApiChat = useCallback(() => {
    setApiChatActive(false)
  }, [setApiChatActive])

  const bridge = useBridgeTabs({
    selectedRanges: ws.selectedRanges,
    showNotice,
    refreshStagingAndCheckpoints: ws.refreshStagingAndCheckpoints,
    refreshMemory: ws.refreshMemory,
    onCloseCenterOverlays: closeCenterOverlays,
    onLeaveApiChat: leaveApiChat,
    onPendingCommand: term.setPendingApproval
  })

  aiResultHandlerRef.current = bridge.setFollowUpMarkdown

  const showingOverlay = Boolean(
    ws.activeEdit ||
      ws.previewFile ||
      api.apiChatActive ||
      bridge.newTabModalOpen ||
      bridge.cdpModalOpen ||
      handoffModalOpen ||
      providersModalOpen ||
      mcpModalOpen ||
      aboutModalOpen ||
      menuOpen ||
      Boolean(term.pendingApproval)
  )

  const { stopWatching, cdpTarget, activeTargetLabel, setTabs, setActiveTabId, setCdpTarget, setLimitWarning } =
    bridge
  const { setMemorySnapshot } = ws
  const { handleSendApiPrompt } = api

  const handleSwitchAndInjectHandoff = useCallback(
    async (opts: {
      target: { kind: 'tab'; tabId: string } | { kind: 'cdp' } | { kind: 'api' }
      toLabel: string
      briefText: string
      includeInstructions: boolean
      autoSend: boolean
    }) => {
      stopWatching()
      if (opts.target.kind === 'api') {
        setActiveEditId(null)
        setPreviewFile(null)
        setApiChatActive(true)
        await window.elixir
          .logMemoryEvent({
            kind: 'handoff',
            summary: `Handoff ${activeTargetLabel ?? 'previous'} -> ${opts.toLabel}`,
            source: opts.toLabel
          })
          .catch(() => {})
        await window.elixir
          .updateMemoryMeta({ lastSource: opts.toLabel })
          .then(setMemorySnapshot)
          .catch(() => {})
        setLimitWarning(null)
        showNotice(`Handed off to ${opts.toLabel}`)
        void handleSendApiPrompt({
          promptText: opts.briefText,
          includeContext: false,
          includeMemory: false
        })
        return
      }

      setApiChatActive(false)
      let bridgeTarget: BridgeTarget
      if (opts.target.kind === 'tab') {
        setCdpTarget(null)
        setActiveEditId(null)
        setPreviewFile(null)
        const snap = await window.elixir.activateTab(opts.target.tabId)
        setTabs(snap.tabs)
        setActiveTabId(snap.activeTabId)
        bridgeTarget = { kind: 'tab', tabId: opts.target.tabId }
      } else if (cdpTarget) {
        setActiveEditId(null)
        setPreviewFile(null)
        bridgeTarget = {
          kind: 'cdp',
          wsUrl: cdpTarget.wsUrl,
          adapterId: cdpTarget.adapterId,
          label: cdpTarget.title
        }
      } else {
        throw new Error('No Chrome CDP target attached.')
      }

      await window.elixir
        .logMemoryEvent({
          kind: 'handoff',
          summary: `Handoff ${activeTargetLabel ?? 'previous'} -> ${opts.toLabel}`,
          source: opts.toLabel
        })
        .catch(() => {})
      await window.elixir
        .updateMemoryMeta({ lastSource: opts.toLabel })
        .then(setMemorySnapshot)
        .catch(() => {})

      const res = await window.elixir.sendPromptToTarget({
        target: bridgeTarget,
        promptText: opts.briefText,
        contextItems: [],
        includeInstructions: opts.includeInstructions,
        autoSend: opts.autoSend
      })
      if (!res.ok) {
        throw new Error(res.reason || 'Failed to inject Handoff Brief (tab may still be loading).')
      }
      setLimitWarning(null)
      showNotice(`Handed off to ${opts.toLabel}`)
    },
    [
      activeTargetLabel,
      cdpTarget,
      handleSendApiPrompt,
      setActiveEditId,
      setActiveTabId,
      setApiChatActive,
      setCdpTarget,
      setLimitWarning,
      setMemorySnapshot,
      setPreviewFile,
      setTabs,
      showNotice,
      stopWatching
    ]
  )

  return (
    <div className="flex h-full w-full flex-col bg-forge-bg text-forge-text">
      {/* Top Header Bar */}
      <header className="flex h-11 shrink-0 items-center justify-between border-b border-forge-border bg-forge-panel px-3">
        <div className="flex items-center gap-2">
          <div className="flex h-6 w-6 items-center justify-center rounded-md bg-forge-accent-soft text-forge-accent ring-1 ring-forge-border">
            <Sparkles className="h-3.5 w-3.5" />
          </div>
          <span className="text-sm font-semibold tracking-tight text-forge-text">ElixirForge</span>
          <span className="rounded bg-forge-elevated px-1.5 py-0.5 text-[10px] font-medium text-forge-muted ring-1 ring-forge-border">
            v{appInfo?.version ?? '0.1.0'}
          </span>
          <div className="mx-1 h-4 w-px bg-forge-border" />
          <MenuBar
            themeId={themeId}
            hasActiveEditor={Boolean(ws.activeEdit || ws.previewFile)}
            terminalOpen={term.terminalOpen}
            onSelectTheme={(id) => {
              setThemeId(id)
              showNotice(`Theme: ${getThemeDefinition(id).label}`)
            }}
            onOpenFolder={() => void ws.handleOpenFolder()}
            onRefreshWorkspace={() => void ws.refreshTree()}
            onCloseOverlayPane={closeCenterOverlays}
            onToggleDevTools={() => void window.elixir.toggleTabDevTools(bridge.activeTabId ?? undefined)}
            onToggleTerminal={() => term.setTerminalOpen((prev) => !prev)}
            onOpenAbout={() => setAboutModalOpen(true)}
            onExit={() => window.close()}
            onOpenChange={setMenuOpen}
          />
          {statusNotice && (
            <span className="ml-2 rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300 ring-1 ring-emerald-400/25">
              {statusNotice}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setProvidersModalOpen(true)}
            className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition ${
              api.readyApiCount > 0
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
                : 'border-forge-border bg-forge-elevated text-slate-200 hover:border-indigo-400/40 hover:text-white'
            }`}
            title="Configure free-tier OpenAI-compatible API fallback chain (OmniRoute, Gemini, OpenRouter, Groq)"
          >
            <Zap className="h-3.5 w-3.5 text-amber-300" />
            <span>{api.readyApiCount > 0 ? `API (${api.readyApiCount})` : 'API Router'}</span>
          </button>
          <button
            type="button"
            onClick={() => setMcpModalOpen(true)}
            className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition ${
              connectedMcpCount > 0
                ? 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20'
                : 'border-forge-border bg-forge-elevated text-slate-200 hover:border-cyan-400/40 hover:text-white'
            }`}
            title="Configure external MCP servers (stdio/http/sse) and inspect Skills"
          >
            <Plug className="h-3.5 w-3.5 text-cyan-300" />
            <span>{connectedMcpCount > 0 ? `MCP (${connectedMcpCount})` : 'MCP & Skills'}</span>
          </button>
          <button
            type="button"
            onClick={() => setHandoffModalOpen(true)}
            className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition ${
              bridge.limitWarning
                ? 'border-amber-400/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                : 'border-forge-border bg-forge-elevated text-slate-200 hover:border-indigo-400/40 hover:text-white'
            }`}
            title="Open Cross-AI Handoff Brief & Switch Target"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            <span>Handoff</span>
          </button>
          <button
            type="button"
            onClick={() => term.setTerminalOpen((prev) => !prev)}
            className="flex items-center gap-1.5 rounded-md border border-forge-border bg-forge-elevated px-2.5 py-1 text-xs text-slate-200 transition hover:border-indigo-400/40 hover:text-white"
          >
            <Terminal className="h-3.5 w-3.5" />
            <span>Terminal</span>
            {term.terminalOpen ? (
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
          workspace={ws.workspace}
          loading={ws.wsLoading}
          error={ws.wsError}
          selectedRanges={ws.selectedRanges}
          onOpenFolder={() => void ws.handleOpenFolder()}
          onRefresh={() => void ws.refreshTree()}
          onToggleSelect={ws.handleToggleSelect}
          onRemoveRangeToken={ws.handleRemoveRangeToken}
          onClearSelection={() => ws.setSelectedRanges(new Map())}
          onCopyContext={() => ws.handleCopyContext()}
          onPreviewFile={(rel, line) => void ws.handlePreviewFile(rel, line)}
          bottomSlot={
            <SharedMemoryPanel
              hasWorkspace={Boolean(ws.workspace)}
              snapshot={ws.memorySnapshot}
              busy={ws.memoryBusy}
              onUpdateMeta={(patch: TaskMetaPatchDto) =>
                ws.runMemoryOp(() => window.elixir.updateMemoryMeta(patch))
              }
              onAddChecklist={(text) => ws.runMemoryOp(() => window.elixir.addChecklistItem(text))}
              onToggleChecklist={(id) => ws.runMemoryOp(() => window.elixir.toggleChecklistItem(id))}
              onRemoveChecklist={(id) => ws.runMemoryOp(() => window.elixir.removeChecklistItem(id))}
              onAddDecision={(text) =>
                ws.runMemoryOp(() => window.elixir.addDecision(text, bridge.activeTargetLabel ?? undefined))
              }
              onRemoveDecision={(id) => ws.runMemoryOp(() => window.elixir.removeDecision(id))}
              onReset={() => ws.runMemoryOp(() => window.elixir.resetMemory())}
              onOpenHandoff={() => setHandoffModalOpen(true)}
            />
          }
        />

        {/* Center Panel: Live Isolated Web-AI Tabs / Monaco Diff / Preview */}
        <main className="flex min-w-0 flex-1 flex-col bg-forge-bg">
          <WebTabStrip
            tabs={bridge.tabs}
            activeTabId={bridge.activeTabId}
            apiChatActive={api.apiChatActive}
            readyApiCount={api.readyApiCount}
            showingOverlay={Boolean(ws.activeEdit || ws.previewFile)}
            onSelectTab={(id) => void bridge.handleSelectTab(id)}
            onSelectApiChat={() => {
              ws.setActiveEditId(null)
              ws.setPreviewFile(null)
              api.setApiChatActive(true)
            }}
            onHibernateTab={(id) => void bridge.handleHibernateTab(id)}
            onCloseTab={(id) => void bridge.handleCloseTab(id)}
            onOpenNewTabModal={() => {
              bridge.setTabModalError(null)
              bridge.setNewTabModalOpen(true)
            }}
          />

          {ws.activeEdit ? (
            <Suspense
              fallback={
                <div className="flex flex-1 items-center justify-center bg-[#0b0e14] text-xs text-slate-400">
                  Loading Monaco Diff Editor...
                </div>
              }
            >
              <MonacoDiffPane
                edit={ws.activeEdit}
                busy={ws.stagingBusy}
                themeId={themeId}
                onAccept={(id) => void ws.handleAcceptIds([id])}
                onReject={(id) => void ws.handleReject(id)}
                onClose={() => ws.setActiveEditId(null)}
              />
            </Suspense>
          ) : ws.previewFile ? (
            <FilePreviewPane
              file={ws.previewFile}
              activeRangeSpec={ws.selectedRanges.get(ws.previewFile.relPath)}
              isInContext={ws.selectedRanges.has(ws.previewFile.relPath)}
              scrollToLine={ws.previewScrollTarget}
              busy={ws.stagingBusy}
              themeId={themeId}
              onAddLineRange={ws.handleAddLineRange}
              onAddFullFile={ws.handleAddFullFile}
              onRemoveFromContext={ws.handleRemoveFileFromContext}
              onStageEdit={ws.handleStageEditorEdit}
              onSaveWithCheckpoint={ws.handleSaveEditorWithCheckpoint}
              onClose={() => ws.setPreviewFile(null)}
            />
          ) : api.apiChatActive ? (
            <ApiChatPane
              readyApiCount={api.readyApiCount}
              selectedFileCount={ws.selectedRanges.size}
              hasWorkspace={Boolean(ws.workspace)}
              messages={api.apiDisplayMessages}
              busy={api.apiBusy}
              statusText={api.apiStatusText}
              streamingText={api.apiStreamingText}
              errorText={api.apiErrorText}
              onSend={api.handleSendApiPrompt}
              onAbort={api.handleAbortApiAgent}
              onClear={api.clearApiChat}
              onOpenProviders={() => setProvidersModalOpen(true)}
            />
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <WebTabsViewport
                tabs={bridge.tabs}
                activeTabId={bridge.activeTabId}
                showWebViewport={!showingOverlay}
                onSelectTab={(id) => void bridge.handleSelectTab(id)}
                onHibernateTab={(id) => void bridge.handleHibernateTab(id)}
                onOpenNewTabModal={() => {
                  bridge.setTabModalError(null)
                  bridge.setNewTabModalOpen(true)
                }}
                onReload={(id) => void window.elixir.reloadTab(id)}
                onBack={(id) => void window.elixir.navBackTab(id)}
                onForward={(id) => void window.elixir.navForwardTab(id)}
                onOpenExternal={(id) => void window.elixir.openTabExternal(id)}
                onOpenCdpModal={() => bridge.setCdpModalOpen(true)}
              />
              <BridgeComposer
                activeTargetLabel={bridge.activeTargetLabel}
                isCdpTarget={Boolean(bridge.cdpTarget)}
                selectedFileCount={ws.selectedRanges.size}
                busy={bridge.bridgeBusy}
                watching={bridge.watching}
                watchStatus={bridge.watchStatus}
                limitWarning={bridge.limitWarning}
                followUpMarkdown={bridge.followUpMarkdown}
                bridgeErrors={bridge.bridgeErrors}
                onSendPrompt={bridge.handleSendPrompt}
                onCaptureAndStage={bridge.handleCaptureAndStage}
                onPasteAndStage={bridge.handlePasteAndStage}
                onSendFollowUp={bridge.handleSendFollowUp}
                onStopWatching={bridge.stopWatching}
                onOpenCdpModal={() => bridge.setCdpModalOpen(true)}
                onOpenHandoff={() => setHandoffModalOpen(true)}
                onDismissAlerts={() => {
                  bridge.setLimitWarning(null)
                  bridge.setBridgeErrors([])
                }}
              />
            </div>
          )}
        </main>

        <StagingPane
          hasWorkspace={Boolean(ws.workspace)}
          pending={ws.pendingEdits}
          checkpoints={ws.checkpoints}
          activeEditId={ws.activeEditId}
          busy={ws.stagingBusy}
          error={ws.stagingError}
          editMode={ws.toolEditMode}
          onToggleEditMode={ws.handleToggleEditMode}
          onSelectEdit={(id) => ws.setActiveEditId(id)}
          onAccept={(id) => void ws.handleAcceptIds([id])}
          onAcceptAll={() => void ws.handleAcceptIds(ws.pendingEdits.map((e) => e.id))}
          onReject={(id) => void ws.handleReject(id)}
          onRejectAll={() => void ws.handleRejectAll()}
          onRestoreCheckpoint={(id) => void ws.handleRestoreCheckpoint(id)}
          onStageTestEdit={() => void ws.handleStageTestEdit()}
        />
      </div>

      {/* Collapsible Bottom Terminal Drawer */}
      {term.terminalOpen && (
        <TerminalPane
          hasWorkspace={Boolean(ws.workspace)}
          workspaceRoot={ws.workspace?.rootPath ?? null}
          lastResult={term.lastTermResult}
          onRequestApproval={term.handleRequestTerminalApproval}
          onHide={() => term.setTerminalOpen(false)}
        />
      )}

      {/* Status Bar */}
      <footer className="flex h-6 shrink-0 items-center justify-between border-t border-forge-border bg-forge-panel px-3 text-[10px] text-slate-400">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1 text-emerald-400">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            IPC Secure
          </span>
          <span>Mode: Free-Tier First</span>
          {ws.workspace && <span className="text-slate-500">Root: {ws.workspace.rootName}</span>}
        </div>
        <div className="flex items-center gap-3 font-mono">
          <span>{appInfo ? `${appInfo.platform}/${appInfo.arch}` : 'detecting...'}</span>
          <span>{appInfo ? `Electron ${appInfo.electron}` : ''}</span>
          <span>{appInfo ? `Node ${appInfo.node}` : ''}</span>
        </div>
      </footer>

      {bridge.newTabModalOpen && (
        <NewTabModal
          adapters={bridge.adapters}
          busy={bridge.tabModalBusy}
          error={bridge.tabModalError}
          onCreateTab={bridge.handleCreateTab}
          onCreateCustomSite={bridge.handleCreateCustomSite}
          onClose={() => bridge.setNewTabModalOpen(false)}
        />
      )}

      {bridge.cdpModalOpen && (
        <CdpAttachModal
          adapters={bridge.adapters}
          attachedTarget={bridge.cdpTarget}
          onAttach={(target: CdpTargetDto, adapterId: string) => {
            bridge.stopWatching()
            bridge.setCdpTarget({ wsUrl: target.webSocketDebuggerUrl, title: target.title, adapterId })
            showNotice(`Attached Chrome CDP: ${target.title}`)
          }}
          onDetach={() => {
            bridge.stopWatching()
            bridge.setCdpTarget(null)
            showNotice('Detached Chrome CDP')
          }}
          onClose={() => bridge.setCdpModalOpen(false)}
        />
      )}

      {handoffModalOpen && (
        <HandoffModal
          hasWorkspace={Boolean(ws.workspace)}
          tabs={bridge.tabs}
          activeTabId={bridge.activeTabId}
          cdpTarget={bridge.cdpTarget}
          fromSource={bridge.activeTargetLabel}
          readyApiCount={api.readyApiCount}
          onOpenProviders={() => setProvidersModalOpen(true)}
          onSwitchAndInject={handleSwitchAndInjectHandoff}
          onClose={() => setHandoffModalOpen(false)}
        />
      )}

      {providersModalOpen && (
        <ProvidersModal
          onProvidersChanged={api.setReadyApiCount}
          onClose={() => setProvidersModalOpen(false)}
        />
      )}

      {mcpModalOpen && (
        <McpModal
          onConnectedCountChanged={setConnectedMcpCount}
          onClose={() => setMcpModalOpen(false)}
        />
      )}

      {aboutModalOpen && (
        <AboutModal
          appInfo={appInfo}
          activeTheme={activeTheme}
          onClose={() => setAboutModalOpen(false)}
        />
      )}

      {term.pendingApproval && (
        <CommandApprovalModal
          assessment={term.pendingApproval.assessment}
          cwd={term.pendingApproval.cwd}
          sourceLabel={
            term.pendingApproval.fromAi
              ? `AI Tool (${term.pendingApproval.callName ?? 'execute_command'})`
              : 'Terminal'
          }
          busy={term.approvalBusy}
          onCancel={() => term.setPendingApproval(null)}
          onApproveOnce={term.handleApproveOnce}
        />
      )}
    </div>
  )
}
