import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Code2,
  Plug,
  Sparkles,
  Terminal,
  Users,
  X,
  Zap
} from 'lucide-react'
import type {
  AppInfo,
  BridgeTarget,
  CdpTargetDto,
  EngineControlValuesDto,
  GoogleLoginInterceptDto,
  TaskMetaPatchDto
} from '@shared/ipc'
import CdpAttachModal from './components/CdpAttachModal'
import CommandApprovalModal from './components/CommandApprovalModal'
import AboutModal from './components/AboutModal'
import FilePreviewPane from './components/FilePreviewPane'
import HandoffModal from './components/HandoffModal'
import McpModal from './components/McpModal'
import MenuBar from './components/MenuBar'
import NewTabModal from './components/NewTabModal'
import ProfileManagerModal from './components/ProfileManagerModal'
import ProvidersModal from './components/ProvidersModal'
import {
  classifyAdapterCategory,
  type ChatEngineTarget
} from './components/ProvidersDropdown'
import SharedMemoryPanel from './components/SharedMemoryPanel'
import StagingPane from './components/StagingPane'
import TerminalPane from './components/TerminalPane'
import UnifiedChatPane, { type UnifiedChatMessage } from './components/UnifiedChatPane'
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
  const [groupsModal, setGroupsModal] = useState<{ focusTabId: string | null } | null>(null)
  const [googleLoginPrompt, setGoogleLoginPrompt] = useState<GoogleLoginInterceptDto | null>(null)

  useEffect(() => {
    return window.elixir.onGoogleLoginIntercepted((payload) => {
      setGoogleLoginPrompt(payload)
    })
  }, [])
  const [providerDropdownOpen, setProviderDropdownOpen] = useState<boolean>(false)
  const [liveViewMode, setLiveViewMode] = useState<'off' | 'split' | 'full'>('off')
  const [unifiedMessages, setUnifiedMessages] = useState<UnifiedChatMessage[]>([])
  const [engineControlsMap, setEngineControlsMap] = useState<Record<string, EngineControlValuesDto>>({})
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

    window.elixir
      .getAllEngineControls()
      .then((map) => {
        if (mounted) setEngineControlsMap(map)
      })
      .catch(() => {})

    return () => {
      mounted = false
    }
  }, [])

  const handleApiAssistantMessage = useCallback(
    (payload: {
      id: string
      content: string
      engineLabel: string
      tools?: string[]
      staged?: string[]
      applied?: string[]
      error?: string
    }) => {
      setUnifiedMessages((prev) => [
        ...prev,
        {
          id: payload.id,
          role: 'assistant',
          content: payload.content,
          engineLabel: payload.engineLabel,
          engineCategory: 'api',
          timestamp: new Date().toISOString(),
          tools: payload.tools,
          staged: payload.staged,
          applied: payload.applied,
          error: payload.error
        }
      ])
    },
    []
  )

  const ws = useWorkspaceStaging({ showNotice })
  const api = useApiAgentChat({
    selectedRanges: ws.selectedRanges,
    showNotice,
    refreshStagingAndCheckpoints: ws.refreshStagingAndCheckpoints,
    refreshMemory: ws.refreshMemory,
    onAssistantMessage: handleApiAssistantMessage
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

  const handleBridgeAssistantCaptured = useCallback(
    (payload: {
      engineLabel: string
      content: string
      staged: string[]
      applied: string[]
      readCount: number
      searchCount: number
      limitWarning: string | null
      errors: string[]
    }) => {
      const tools: string[] = []
      if (payload.readCount > 0) tools.push(`${payload.readCount} read(s)`)
      if (payload.searchCount > 0) tools.push(`${payload.searchCount} search(es)`)
      const category =
        payload.engineLabel.toLowerCase().includes('ai studio') ||
        payload.engineLabel.toLowerCase().includes('cdp')
          ? 'playground'
          : 'web-ai'
      setUnifiedMessages((prev) => [
        ...prev,
        {
          id: `web-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
          role: 'assistant',
          content: payload.content,
          engineLabel: payload.engineLabel,
          engineCategory: category,
          timestamp: new Date().toISOString(),
          tools: tools.length > 0 ? tools : undefined,
          staged: payload.staged,
          applied: payload.applied,
          limitWarning: payload.limitWarning,
          error: payload.errors.length > 0 ? payload.errors.join(' | ') : undefined
        }
      ])
    },
    []
  )

  const bridge = useBridgeTabs({
    selectedRanges: ws.selectedRanges,
    showNotice,
    refreshStagingAndCheckpoints: ws.refreshStagingAndCheckpoints,
    refreshMemory: ws.refreshMemory,
    onCloseCenterOverlays: closeCenterOverlays,
    onLeaveApiChat: leaveApiChat,
    onPendingCommand: term.setPendingApproval,
    onAssistantCaptured: handleBridgeAssistantCaptured
  })

  aiResultHandlerRef.current = bridge.setFollowUpMarkdown

  const selectedApiProvider = api.selectedProviderId
    ? api.providers.find((p) => p.id === api.selectedProviderId) ?? null
    : null

  const activeEngine: ChatEngineTarget | null = api.apiChatActive
    ? {
        category: 'api',
        kind: 'api',
        providerId: api.selectedProviderId,
        label: selectedApiProvider ? selectedApiProvider.name : 'Fallback Chain (Auto)',
        model: selectedApiProvider?.model,
        ready: selectedApiProvider
          ? selectedApiProvider.enabled &&
            Boolean(selectedApiProvider.baseUrl.trim()) &&
            Boolean(selectedApiProvider.model.trim()) &&
            (!selectedApiProvider.requiresKey || selectedApiProvider.hasApiKey)
          : api.readyApiCount > 0
      }
    : bridge.cdpTarget
      ? {
          category: 'playground',
          kind: 'cdp',
          wsUrl: bridge.cdpTarget.wsUrl,
          adapterId: bridge.cdpTarget.adapterId,
          label: bridge.cdpTarget.title
        }
      : bridge.activeTabObj
        ? {
            category: classifyAdapterCategory(bridge.activeTabObj.adapterId),
            kind: 'tab',
            tabId: bridge.activeTabObj.id,
            adapterId: bridge.activeTabObj.adapterId,
            label: bridge.activeTabObj.label,
            status: bridge.activeTabObj.status
          }
        : api.readyApiCount > 0
          ? {
              category: 'api',
              kind: 'api',
              providerId: null,
              label: 'Fallback Chain (Auto)',
              ready: true
            }
          : null

  const activeEngineKey = activeEngine
    ? activeEngine.kind === 'api'
      ? `api:${activeEngine.providerId ?? 'auto'}`
      : activeEngine.kind === 'cdp'
        ? `cdp:${activeEngine.adapterId}`
        : `tab:${activeEngine.tabId}`
    : null

  const activeControlValues: EngineControlValuesDto = activeEngineKey
    ? engineControlsMap[activeEngineKey] ?? {}
    : {}

  const lastLiveControlsSyncRef = useRef<Record<string, string>>({})
  useEffect(() => {
    if (!activeEngine || activeEngine.category !== 'playground' || activeEngine.kind !== 'tab' || !activeEngineKey) {
      return
    }
    const g = bridge.ghostStatuses.find((item) => item.accountId === activeEngine.tabId)
    const live = g?.liveControls
    if (!live?.updatedAt) return
    if (lastLiveControlsSyncRef.current[activeEngineKey] === live.updatedAt) return
    lastLiveControlsSyncRef.current[activeEngineKey] = live.updatedAt
    const patch: Partial<EngineControlValuesDto> = {}
    if (live.currentModelId) patch.model = live.currentModelId
    if (live.currentThinkingLevel) patch.thinkingLevel = live.currentThinkingLevel
    if (Object.keys(patch).length > 0) {
      setEngineControlsMap((prev) => ({
        ...prev,
        [activeEngineKey]: {
          ...(prev[activeEngineKey] ?? {}),
          ...patch
        }
      }))
    }
  }, [activeEngine, activeEngineKey, bridge.ghostStatuses])

  const handleUpdateEngineControls = useCallback(
    (patch: Partial<EngineControlValuesDto>, applyLive = false) => {
      if (!activeEngine || !activeEngineKey) return
      const nextValues: EngineControlValuesDto = {
        ...(engineControlsMap[activeEngineKey] ?? {}),
        ...patch
      }
      setEngineControlsMap((prev) => ({ ...prev, [activeEngineKey]: nextValues }))

      if (applyLive && activeEngine.kind !== 'api') {
        const target: BridgeTarget =
          activeEngine.kind === 'cdp'
            ? {
                kind: 'cdp',
                wsUrl: activeEngine.wsUrl,
                adapterId: activeEngine.adapterId,
                label: activeEngine.label
              }
            : { kind: 'tab', tabId: activeEngine.tabId }
        void window.elixir
          .applyEngineControls({
            engineKey: activeEngineKey,
            target,
            values: patch
          })
          .then((res) => {
            if (res.applied.length > 0) {
              showNotice(`Applied: ${res.applied.join(', ')}`)
            } else if (res.skipped.length > 0) {
              showNotice(`Control skipped (${res.skipped.join(', ')})`)
            } else if (res.reason) {
              showNotice(res.reason)
            }
          })
          .catch((err: unknown) => {
            showNotice(err instanceof Error ? err.message : 'Failed to apply engine control')
          })
      } else {
        void window.elixir
          .setEngineControls(activeEngineKey, nextValues)
          .catch(() => {})
      }
    },
    [activeEngine, activeEngineKey, engineControlsMap, showNotice]
  )

  const showingOverlay = Boolean(
    liveViewMode === 'off' ||
      ws.activeEdit ||
      ws.previewFile ||
      bridge.newTabModalOpen ||
      groupsModal !== null ||
      googleLoginPrompt !== null ||
      bridge.cdpModalOpen ||
      handoffModalOpen ||
      providersModalOpen ||
      mcpModalOpen ||
      aboutModalOpen ||
      menuOpen ||
      providerDropdownOpen ||
      Boolean(term.pendingApproval)
  )

  const { stopWatching, cdpTarget, activeTargetLabel, setTabs, setActiveTabId, setCdpTarget, setLimitWarning } =
    bridge
  const { setMemorySnapshot } = ws
  const { handleSendApiPrompt } = api

  const handleUnifiedSend = useCallback(
    async (opts: {
      promptText: string
      includeContext: boolean
      includeInstructions: boolean
      includeMemory: boolean
      attachmentPaths: string[]
      autoSend: boolean
      autoCapture: boolean
      autoReplyReads: boolean
    }): Promise<boolean> => {
      if (!activeEngine) return false
      const contextLabels = opts.includeContext
        ? Array.from(ws.selectedRanges.entries()).map(([rel, range]) => (range ? `${rel} (L${range})` : rel))
        : []
      const userMsgId = `u-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`
      setUnifiedMessages((prev) => [
        ...prev,
        {
          id: userMsgId,
          role: 'user',
          content: opts.promptText.trim() || '(Sent context / attachments)',
          timestamp: new Date().toISOString(),
          contextLabels,
          attachments: opts.attachmentPaths
        }
      ])

      if (activeEngine.category === 'api') {
        return api.handleSendApiPrompt({
          promptText: opts.promptText,
          includeContext: opts.includeContext,
          includeMemory: opts.includeMemory,
          attachmentPaths: opts.attachmentPaths,
          preferredProviderId: activeEngine.providerId,
          modelOverride: activeControlValues.model,
          temperature: activeControlValues.temperature,
          systemPrompt: activeControlValues.systemPrompt
        })
      }

      return bridge.handleSendPrompt({
        promptText: opts.promptText,
        includeContext: opts.includeContext,
        includeInstructions: opts.includeInstructions,
        attachmentPaths: opts.attachmentPaths,
        autoSend: opts.autoSend,
        autoCapture: opts.autoCapture,
        autoReplyReads: opts.autoReplyReads
      })
    },
    [activeControlValues.model, activeControlValues.systemPrompt, activeControlValues.temperature, activeEngine, api, bridge, ws.selectedRanges]
  )

  const openGroupsModal = (focusTabId: string | null = null) => {
    bridge.setTabModalError(null)
    setGroupsModal({ focusTabId })
  }

  const handleOpenStagedFile = useCallback(
    (relPath: string) => {
      const pending = ws.pendingEdits.find((e) => e.relPath === relPath)
      if (pending) {
        ws.setPreviewFile(null)
        ws.setActiveEditId(pending.id)
      } else {
        void ws.handlePreviewFile(relPath)
      }
    },
    [ws]
  )

  const handleRemoveContextFile = useCallback(
    (relPath: string) => {
      ws.setSelectedRanges((prev) => {
        const next = new Map(prev)
        next.delete(relPath)
        return next
      })
    },
    [ws]
  )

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
            onClick={() => openGroupsModal()}
            className="flex items-center gap-1.5 rounded-md border border-forge-border bg-forge-elevated px-2.5 py-1 text-xs text-forge-text transition hover:border-forge-accent/50"
            title="Manage groups (shared logins) and tabs"
          >
            <Users className="h-3.5 w-3.5" />
            <span>Groups</span>
          </button>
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

        {/* Center Panel: Single Unified Chat / Optional Live View / Monaco Diff / Preview */}
        <main className="relative flex min-w-0 flex-1 flex-col bg-forge-bg">
          {ws.activeEdit ? (
            <Suspense
              fallback={
                <div className="flex flex-1 items-center justify-center bg-forge-bg text-xs text-forge-muted">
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
          ) : (
            <div className="flex min-h-0 flex-1 flex-row">
              {liveViewMode !== 'full' && (
                <div className="flex min-w-0 flex-1 flex-col">
                  <UnifiedChatPane
                    hasWorkspace={Boolean(ws.workspace)}
                    workspaceEntries={ws.workspace?.entries}
                    selectedRanges={ws.selectedRanges}
                    adapters={bridge.adapters}
                    tabs={bridge.tabs}
                    profiles={bridge.profiles}
                    ghostStatuses={bridge.ghostStatuses}
                    ghostSyncingTabId={bridge.ghostSyncingTabId}
                    cdpTarget={bridge.cdpTarget}
                    providers={api.providers}
                    readyApiCount={api.readyApiCount}
                    activeEngine={activeEngine}
                    controlValues={activeControlValues}
                    onUpdateControls={handleUpdateEngineControls}
                    messages={unifiedMessages}
                    busy={activeEngine?.category === 'api' ? api.apiBusy : bridge.bridgeBusy}
                    watching={bridge.watching}
                    watchStatus={bridge.watchStatus}
                    apiStatusText={api.apiStatusText}
                    apiStreamingText={api.apiStreamingText}
                    apiErrorText={api.apiErrorText}
                    limitWarning={bridge.limitWarning}
                    followUpMarkdown={bridge.followUpMarkdown}
                    bridgeErrors={bridge.bridgeErrors}
                    onSelectTab={(id) => void bridge.handleSelectTab(id)}
                    onSelectCdp={() => {
                      api.setApiChatActive(false)
                      closeCenterOverlays()
                    }}
                    onSelectApi={(providerId) => {
                      bridge.stopWatching()
                      closeCenterOverlays()
                      api.setSelectedProviderId(providerId)
                      api.setApiChatActive(true)
                    }}
                    onAddWebOrPlayground={() => {
                      bridge.setTabModalError(null)
                      bridge.setNewTabModalOpen(true)
                    }}
                    onEditTab={(tabId) => openGroupsModal(tabId)}
                    onDismissSessionWarning={(tabId) => void bridge.handleDismissSessionWarning(tabId)}
                    onManageWeb={() => {
                      closeCenterOverlays()
                      setLiveViewMode('full')
                    }}
                    onManagePlaygrounds={() => bridge.setCdpModalOpen(true)}
                    onAddOrManageApi={() => setProvidersModalOpen(true)}
                    liveViewMode={liveViewMode}
                    onToggleSplitView={() => {
                      closeCenterOverlays()
                      setLiveViewMode((prev) => (prev === 'split' ? 'off' : 'split'))
                    }}
                    onOpenFullLiveView={() => {
                      closeCenterOverlays()
                      setLiveViewMode('full')
                    }}
                    onSyncGhostTab={(tabId) => void bridge.handleSyncGhostTab(tabId)}
                    onLoginGhostTab={(tabId) => void bridge.handleLoginGhostTab(tabId)}
                    onStopGhostTab={(tabId) => void bridge.handleStopGhostTab(tabId)}
                    onSendPrompt={handleUnifiedSend}
                    onStop={() => {
                      if (activeEngine?.category === 'api') api.handleAbortApiAgent()
                      else bridge.stopWatching()
                    }}
                    onCaptureAndStage={() => void bridge.handleCaptureAndStage()}
                    onPasteAndStage={() => void bridge.handlePasteAndStage()}
                    onSendFollowUp={(md, send) => void bridge.handleSendFollowUp(md, send)}
                    onOpenStagedFile={handleOpenStagedFile}
                    onRemoveContextFile={handleRemoveContextFile}
                    onOpenHandoff={() => setHandoffModalOpen(true)}
                    onDismissAlerts={() => {
                      bridge.setLimitWarning(null)
                      bridge.setBridgeErrors([])
                    }}
                    onClearMessages={() => {
                      setUnifiedMessages([])
                      api.clearApiChat()
                    }}
                    onDropdownOpenChange={setProviderDropdownOpen}
                  />
                </div>
              )}

              {liveViewMode !== 'off' && (
                <div
                  className={`flex min-h-0 flex-col bg-forge-bg ${
                    liveViewMode === 'split'
                      ? 'w-[48%] min-w-[320px] max-w-[720px] shrink-0 border-l border-forge-border'
                      : 'min-w-0 flex-1'
                  }`}
                >
                  <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-forge-border bg-forge-panel px-2.5 text-[11px]">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-medium text-forge-text">
                        {liveViewMode === 'split' ? 'Live Web (Split)' : 'Login / Live View'}
                      </span>
                      {liveViewMode === 'full' && (
                        <span className="hidden text-[10px] text-forge-muted sm:inline">
                          One-time sign-in, CAPTCHA & selector debugging
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void window.elixir.toggleTabDevTools(bridge.activeTabId ?? undefined)}
                        className="flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-2 py-0.5 text-[10px] text-forge-muted hover:text-forge-text"
                        title="Toggle DevTools (F12)"
                      >
                        <Code2 className="h-3 w-3" />
                        <span>F12</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setLiveViewMode((prev) => (prev === 'split' ? 'full' : 'split'))
                        }
                        className="rounded border border-forge-border bg-forge-elevated px-2 py-0.5 text-[10px] text-forge-text hover:border-forge-accent/50"
                        title={
                          liveViewMode === 'split'
                            ? 'Expand to full center Login / Live View'
                            : 'Dock side-by-side next to Unified Chat'
                        }
                      >
                        {liveViewMode === 'split' ? 'Full' : 'Split'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setLiveViewMode('off')}
                        className="flex items-center gap-1 rounded border border-forge-accent/40 bg-forge-accent-soft px-2 py-0.5 text-[10px] font-medium text-forge-text hover:bg-forge-accent/25"
                      >
                        <X className="h-3 w-3" />
                        <span>{liveViewMode === 'split' ? 'Hide' : 'Back'}</span>
                      </button>
                    </div>
                  </div>
                  <WebTabStrip
                    tabs={bridge.tabs}
                    profiles={bridge.profiles}
                    onEditTab={openGroupsModal}
                    activeTabId={bridge.activeTabId}
                    apiChatActive={false}
                    readyApiCount={api.readyApiCount}
                    showingOverlay={showingOverlay}
                    onSelectTab={(id) => void bridge.handleSelectTab(id)}
                    onSelectApiChat={() => {
                      setLiveViewMode('off')
                      api.setApiChatActive(true)
                    }}
                    onHibernateTab={(id) => void bridge.handleHibernateTab(id)}
                    onCloseTab={(id) => void bridge.handleCloseTab(id)}
                    onOpenNewTabModal={() => {
                      bridge.setTabModalError(null)
                      bridge.setNewTabModalOpen(true)
                    }}
                  />
                  <WebTabsViewport
                    tabs={bridge.tabs}
                    profiles={bridge.profiles}
                    activeTabId={bridge.activeTabId}
                    showWebViewport={!showingOverlay}
                    onSelectTab={(id) => void bridge.handleSelectTab(id)}
                    onHibernateTab={(id) => void bridge.handleHibernateTab(id)}
                    onEditTab={openGroupsModal}
                    onOpenNewTabModal={() => {
                      bridge.setTabModalError(null)
                      bridge.setNewTabModalOpen(true)
                    }}
                    onReload={(id) => void window.elixir.reloadTab(id)}
                    onBack={(id) => void window.elixir.navBackTab(id)}
                    onForward={(id) => void window.elixir.navForwardTab(id)}
                    onOpenExternal={(id) => void window.elixir.openTabExternal(id)}
                    onOpenCdpModal={() => bridge.setCdpModalOpen(true)}
                    onLoginGhostTab={(id) => void bridge.handleLoginGhostTab(id)}
                    onDismissSessionWarning={(id) => void bridge.handleDismissSessionWarning(id)}
                  />
                </div>
              )}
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
          profiles={bridge.profiles}
          busy={bridge.tabModalBusy}
          error={bridge.tabModalError}
          onCreateTab={bridge.handleCreateTab}
          onCreateProfile={bridge.handleCreateProfile}
          onCreateCustomSite={bridge.handleCreateCustomSite}
          onManageGroups={() => {
            bridge.setNewTabModalOpen(false)
            openGroupsModal()
          }}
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
          onClose={() => {
            setProvidersModalOpen(false)
            void api.refreshProviders()
          }}
        />
      )}

      {mcpModalOpen && (
        <McpModal
          onConnectedCountChanged={setConnectedMcpCount}
          onClose={() => setMcpModalOpen(false)}
        />
      )}

      {groupsModal && (
        <ProfileManagerModal
          tabs={bridge.tabs}
          profiles={bridge.profiles}
          focusTabId={groupsModal.focusTabId}
          error={bridge.tabModalError}
          onCreateProfile={bridge.handleCreateProfile}
          onRenameProfile={bridge.handleRenameProfile}
          onDeleteProfile={bridge.handleDeleteProfile}
          onUpdateTab={bridge.handleUpdateTab}
          onHibernateTab={(id) => void bridge.handleHibernateTab(id)}
          onCloseTab={(id) => void bridge.handleCloseTab(id)}
          onClose={() => setGroupsModal(null)}
        />
      )}

      {googleLoginPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-2xl border border-forge-border bg-forge-panel p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-forge-text">
                  Google Sign-In detected for group {googleLoginPrompt.profileLabel}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-forge-muted">
                  Signing in once through official Chrome (CDP) gives you a trusted, BotGuard-free
                  session that automatically syncs into <strong className="text-forge-text">every</strong>{' '}
                  tab in <strong className="text-forge-text">{googleLoginPrompt.profileLabel}</strong>{' '}
                  (AI Studio, ChatGPT, Claude, etc.).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGoogleLoginPrompt(null)}
                className="rounded p-1 text-forge-muted hover:bg-forge-elevated hover:text-forge-text"
                title="Cancel"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const prompt = googleLoginPrompt
                  setGoogleLoginPrompt(null)
                  void window.elixir.continueGoogleLoginInTab(
                    prompt.tabId,
                    prompt.authUrl,
                    prompt.isPopup
                  )
                }}
                className="rounded-lg border border-forge-border bg-forge-elevated px-3 py-1.5 text-xs text-forge-muted hover:text-forge-text"
              >
                Continue in Tab Anyway
              </button>
              <button
                type="button"
                onClick={() => {
                  const prompt = googleLoginPrompt
                  setGoogleLoginPrompt(null)
                  void bridge.handleLoginGhostTab(prompt.tabId)
                }}
                className="rounded-lg border border-emerald-500/45 bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/30"
              >
                Continue via Chrome (CDP)
              </button>
            </div>
          </div>
        </div>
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
