import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Bot,
  Brain,
  Camera,
  Check,
  ChevronDown,
  ClipboardPaste,
  Clock,
  Copy,
  Cpu,
  Eraser,
  Eye,
  FileDiff,
  FileText,
  FlaskConical,
  Globe,
  Image as ImageIcon,
  Loader2,
  PanelRight,
  Paperclip,
  Pause,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  Thermometer,
  User,
  Wrench,
  X,
  Zap
} from 'lucide-react'
import type {
  AccountProfileDto,
  BrowserTabDto,
  EngineControlValuesDto,
  FileNode,
  GhostTargetStatusDto,
  ProviderPublicDto,
  SiteAdapterDto
} from '@shared/ipc'
import ProvidersDropdown, {
  type ChatEngineCategory,
  type ChatEngineTarget
} from './ProvidersDropdown'

export interface UnifiedChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  engineLabel?: string
  engineCategory?: ChatEngineCategory
  timestamp: string
  contextLabels?: string[]
  attachments?: string[]
  tools?: string[]
  staged?: string[]
  applied?: string[]
  limitWarning?: string | null
  error?: string
}

const ATTACHABLE_EXTS = new Set(['.txt', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.pdf', '.md', '.json'])
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])

function GhostIdleBadge({ status }: { status: GhostTargetStatusDto | null }) {
  const idleStopAt =
    status?.state === 'ready' && !status.idleTimerPaused ? status.idleStopAt : undefined
  const isPaused = Boolean(status?.state === 'ready' && status.idleTimerPaused)
  const [nowMs, setNowMs] = useState<number>(() => Date.now())

  useEffect(() => {
    if (typeof idleStopAt !== 'number') return
    setNowMs(Date.now())
    const timer = window.setInterval(() => {
      setNowMs(Date.now())
    }, 1000)
    return () => window.clearInterval(timer)
  }, [idleStopAt])

  if (isPaused) {
    return (
      <span
        className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-amber-200/90"
        title="Response active — auto-sleep timer is paused (resets to 5:00 when finished)"
      >
        <Pause className="h-2.5 w-2.5 text-amber-300/90" />
        <span>Sleep Paused</span>
      </span>
    )
  }

  if (typeof idleStopAt !== 'number') return null
  const sec = Math.max(0, Math.ceil((idleStopAt - nowMs) / 1000))
  const m = Math.floor(sec / 60)
  const s = sec % 60
  const label = `${m}:${String(s).padStart(2, '0')}`

  return (
    <span
      className="inline-flex shrink-0 items-center gap-1.5 rounded border border-forge-border bg-forge-elevated px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums text-forge-text/85"
      title="Auto-sleep countdown (5 min idle) — Ghost Chrome stays parked at ~0% CPU until then"
    >
      <Clock className="h-2.5 w-2.5 text-forge-accent/80" />
      <span>{label}</span>
    </span>
  )
}

function flattenAttachableFiles(nodes: FileNode[] | undefined): FileNode[] {
  if (!nodes) return []
  const out: FileNode[] = []
  const walk = (list: FileNode[]) => {
    for (const node of list) {
      if (node.kind === 'dir') {
        walk(node.children ?? [])
      } else if (!node.sensitive) {
        const dot = node.name.lastIndexOf('.')
        const ext = dot >= 0 ? node.name.slice(dot).toLowerCase() : ''
        if (ATTACHABLE_EXTS.has(ext) && (node.size ?? 0) <= 20 * 1024 * 1024) {
          out.push(node)
        }
      }
    }
  }
  walk(nodes)
  return out
}

function shortClock(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

interface UnifiedChatPaneProps {
  hasWorkspace: boolean
  workspaceEntries?: FileNode[]
  selectedRanges: Map<string, string>
  adapters: SiteAdapterDto[]
  tabs: BrowserTabDto[]
  profiles: AccountProfileDto[]
  ghostStatuses?: GhostTargetStatusDto[]
  ghostSyncingTabId?: string | null
  cdpTarget: { wsUrl: string; title: string; adapterId: string } | null
  providers: ProviderPublicDto[]
  readyApiCount: number
  activeEngine: ChatEngineTarget | null
  controlValues: EngineControlValuesDto
  onUpdateControls: (patch: Partial<EngineControlValuesDto>, applyLive?: boolean) => void
  messages: UnifiedChatMessage[]
  busy: boolean
  watching: boolean
  watchStatus: string
  apiStatusText: string
  apiStreamingText: string
  apiErrorText: string | null
  limitWarning: string | null
  followUpMarkdown: string
  bridgeErrors: string[]
  onSelectTab: (tabId: string) => void
  onSelectCdp: () => void
  onSelectApi: (providerId: string | null) => void
  onAddWebOrPlayground: (category: 'web-ai' | 'playground') => void
  onEditTab?: (tabId: string) => void
  onDismissSessionWarning?: (tabId: string) => void
  onManageWeb: () => void
  onManagePlaygrounds: () => void
  onAddOrManageApi: () => void
  liveViewMode: 'off' | 'split' | 'full'
  onToggleSplitView: () => void
  onOpenFullLiveView: () => void
  onSyncGhostTab?: (tabId: string) => void
  onLoginGhostTab?: (tabId: string) => void
  onStopGhostTab?: (tabId: string) => void
  onSendPrompt: (opts: {
    promptText: string
    includeContext: boolean
    includeInstructions: boolean
    includeMemory: boolean
    attachmentPaths: string[]
    autoSend: boolean
    autoCapture: boolean
    autoReplyReads: boolean
  }) => Promise<boolean>
  onStop: () => void
  onCaptureAndStage: () => void
  onPasteAndStage: () => void
  onSendFollowUp: (markdown: string, autoSend: boolean) => void
  onOpenStagedFile: (relPath: string) => void
  onRemoveContextFile: (relPath: string) => void
  onOpenHandoff: () => void
  onDismissAlerts: () => void
  onClearMessages: () => void
  onDropdownOpenChange?: (open: boolean) => void
}

export default function UnifiedChatPane({
  hasWorkspace,
  workspaceEntries,
  selectedRanges,
  adapters,
  tabs,
  profiles,
  ghostStatuses = [],
  ghostSyncingTabId = null,
  cdpTarget,
  providers,
  readyApiCount,
  activeEngine,
  controlValues,
  onUpdateControls,
  messages,
  busy,
  watching,
  watchStatus,
  apiStatusText,
  apiStreamingText,
  apiErrorText,
  limitWarning,
  followUpMarkdown,
  bridgeErrors,
  onSelectTab,
  onSelectCdp,
  onSelectApi,
  onAddWebOrPlayground,
  onEditTab,
  onDismissSessionWarning,
  onManageWeb,
  onManagePlaygrounds,
  onAddOrManageApi,
  liveViewMode,
  onToggleSplitView,
  onOpenFullLiveView,
  onSyncGhostTab,
  onLoginGhostTab,
  onStopGhostTab,
  onSendPrompt,
  onStop,
  onCaptureAndStage,
  onPasteAndStage,
  onSendFollowUp,
  onOpenStagedFile,
  onRemoveContextFile,
  onOpenHandoff,
  onDismissAlerts,
  onClearMessages,
  onDropdownOpenChange
}: UnifiedChatPaneProps) {
  const [prompt, setPrompt] = useState('')
  const [includeContext, setIncludeContext] = useState(true)
  const [includeInstructions, setIncludeInstructions] = useState(true)
  const [includeMemory, setIncludeMemory] = useState(true)
  const [autoSend, setAutoSend] = useState(true)
  const [autoCapture, setAutoCapture] = useState(true)
  const [autoReplyReads, setAutoReplyReads] = useState(true)
  const [attachments, setAttachments] = useState<string[]>([])
  const [attachOpen, setAttachOpen] = useState(false)
  const [attachQuery, setAttachQuery] = useState('')
  const [copiedFollowUp, setCopiedFollowUp] = useState(false)
  const [providerMenuOpen, setProviderMenuOpen] = useState(false)
  const [controlMenuOpen, setControlMenuOpen] = useState<'model' | 'thinking' | 'temp' | 'system' | null>(null)
  const [apiModelsList, setApiModelsList] = useState<string[]>([])
  const [apiModelsLoading, setApiModelsLoading] = useState(false)
  const [customModelInput, setCustomModelInput] = useState('')

  const endRef = useRef<HTMLDivElement | null>(null)
  const attachPopoverRef = useRef<HTMLDivElement | null>(null)
  const controlsBarRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    onDropdownOpenChange?.(providerMenuOpen || attachOpen || controlMenuOpen !== null)
  }, [attachOpen, controlMenuOpen, onDropdownOpenChange, providerMenuOpen])

  useEffect(() => {
    setControlMenuOpen(null)
    setApiModelsList([])
  }, [activeEngine?.kind, activeEngine?.label])

  useEffect(() => {
    if (!controlMenuOpen) return
    const handleOutside = (ev: MouseEvent) => {
      if (controlsBarRef.current && !controlsBarRef.current.contains(ev.target as Node)) {
        setControlMenuOpen(null)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [controlMenuOpen])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, apiStreamingText, busy, watching])

  useEffect(() => {
    if (!attachOpen) return
    const handleOutside = (ev: MouseEvent) => {
      if (attachPopoverRef.current && !attachPopoverRef.current.contains(ev.target as Node)) {
        setAttachOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [attachOpen])

  const attachableFiles = useMemo(
    () => flattenAttachableFiles(workspaceEntries),
    [workspaceEntries]
  )

  const filteredAttachable = useMemo(() => {
    const q = attachQuery.trim().toLowerCase()
    const list = q
      ? attachableFiles.filter((f) => f.relPath.toLowerCase().includes(q))
      : attachableFiles
    return list.slice(0, 60)
  }, [attachQuery, attachableFiles])

  const isApiTarget = activeEngine?.category === 'api'
  const isWebOrPlayground =
    activeEngine?.category === 'web-ai' || activeEngine?.category === 'playground'
  const activePlaygroundTabId =
    activeEngine?.category === 'playground' && activeEngine.kind === 'tab'
      ? activeEngine.tabId
      : null
  const activeGhostStatus = activePlaygroundTabId
    ? ghostStatuses.find((g) => g.accountId === activePlaygroundTabId) ?? null
    : null
  const isGhostSyncing =
    Boolean(activePlaygroundTabId && ghostSyncingTabId === activePlaygroundTabId) ||
    activeGhostStatus?.state === 'starting' ||
    activeGhostStatus?.state === 'syncing'
  const activeAdapter =
    activeEngine && activeEngine.kind !== 'api'
      ? adapters.find((a) => a.id === activeEngine.adapterId) ?? null
      : null
  const adapterControls = activeAdapter?.controls ?? null
  const activeApiProviderObj =
    activeEngine?.kind === 'api' && activeEngine.providerId
      ? providers.find((p) => p.id === activeEngine.providerId) ?? null
      : null
  const liveGhostControls = activeGhostStatus?.liveControls
  const effectiveModels =
    liveGhostControls?.models && liveGhostControls.models.length > 0
      ? liveGhostControls.models.map((m) => ({ ...m, badge: undefined as string | undefined }))
      : adapterControls?.models
  const effectiveThinkingLevels =
    liveGhostControls?.thinkingLevels && liveGhostControls.thinkingLevels.length > 0
      ? liveGhostControls.thinkingLevels
      : adapterControls?.thinkingLevels
  const effectiveSupportsTemperature =
    typeof liveGhostControls?.hasTemperature === 'boolean'
      ? liveGhostControls.hasTemperature
      : Boolean(adapterControls?.supportsTemperature)
  const activeModelDisplayLabel =
    effectiveModels?.find((m) => m.id === controlValues.model)?.label ||
    controlValues.model ||
    liveGhostControls?.currentModelLabel ||
    (isApiTarget
      ? activeApiProviderObj?.model || 'Auto Model'
      : effectiveModels?.[0]?.label || 'Default Model')
  const activeRunning = busy || watching
  const selectedItems = Array.from(selectedRanges.entries())

  const fetchApiModelsIfNeeded = async () => {
    if (!activeApiProviderObj || apiModelsLoading || apiModelsList.length > 0) return
    setApiModelsLoading(true)
    try {
      const res = await window.elixir.listProviderModels({
        id: activeApiProviderObj.id,
        baseUrl: activeApiProviderObj.baseUrl
      })
      if (res.ok && res.models.length > 0) {
        setApiModelsList(res.models.slice(0, 50))
      }
    } catch {
      // Ignore probe errors; custom model input still works.
    } finally {
      setApiModelsLoading(false)
    }
  }

  const allErrors = [...bridgeErrors, ...(apiErrorText ? [apiErrorText] : [])]

  const toggleAttachment = (relPath: string) => {
    setAttachments((prev) =>
      prev.includes(relPath) ? prev.filter((p) => p !== relPath) : [...prev, relPath].slice(0, 10)
    )
  }

  const handleSubmit = async () => {
    if (!activeEngine || activeRunning) return
    const hasPayload =
      Boolean(prompt.trim()) ||
      (includeContext && selectedItems.length > 0) ||
      attachments.length > 0
    if (!hasPayload) return

    const ok = await onSendPrompt({
      promptText: prompt,
      includeContext,
      includeInstructions,
      includeMemory,
      attachmentPaths: attachments,
      autoSend,
      autoCapture,
      autoReplyReads
    })
    if (ok) {
      setPrompt('')
      setAttachments([])
      if (isWebOrPlayground && includeInstructions) {
        setIncludeInstructions(false)
      }
    }
  }

  const handleCopyFollowUp = () => {
    void navigator.clipboard.writeText(followUpMarkdown).then(() => {
      setCopiedFollowUp(true)
      setTimeout(() => setCopiedFollowUp(false), 1800)
    })
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-forge-bg text-forge-text">
      {/* Unified Chat Header */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-forge-border bg-forge-panel/60 px-3">
        <div className="flex min-w-0 items-center gap-2">
          <ProvidersDropdown
            tabs={tabs}
            profiles={profiles}
            ghostStatuses={ghostStatuses}
            cdpTarget={cdpTarget}
            providers={providers}
            readyApiCount={readyApiCount}
            activeEngine={activeEngine}
            onSelectTab={onSelectTab}
            onSelectCdp={onSelectCdp}
            onSelectApi={onSelectApi}
            onAddWebOrPlayground={onAddWebOrPlayground}
            onEditTab={onEditTab}
            onManageWeb={onManageWeb}
            onManagePlaygrounds={onManagePlaygrounds}
            onAddOrManageApi={onAddOrManageApi}
            onOpenChange={setProviderMenuOpen}
          />
          {activeEngine && (
            <span className="hidden rounded border border-forge-border bg-forge-elevated px-1.5 py-0.5 font-mono text-[9px] text-forge-muted sm:inline-flex">
              {activeEngine.category === 'api'
                ? activeEngine.providerId
                  ? activeEngine.model || 'API'
                  : 'Auto Fallback'
                : activeEngine.kind === 'cdp'
                  ? 'CDP Bridge'
                  : activeEngine.category === 'playground'
                    ? activeGhostStatus?.state === 'ready'
                      ? 'Ghost Ready'
                      : activeGhostStatus?.state === 'logging-in'
                        ? 'Official Chrome Open'
                        : activeGhostStatus?.state === 'needs-login'
                          ? 'Login Needed'
                          : activeGhostStatus?.state === 'syncing' || activeGhostStatus?.state === 'starting'
                            ? 'Ghost Syncing'
                            : 'Ghost Playground'
                    : 'Web-AI'}
            </span>
          )}
          {activeEngine?.category === 'playground' && <GhostIdleBadge status={activeGhostStatus} />}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {activePlaygroundTabId && onLoginGhostTab && activeGhostStatus?.state !== 'logging-in' && (
            <button
              type="button"
              disabled={isGhostSyncing}
              onClick={() => onLoginGhostTab(activePlaygroundTabId)}
              className={`flex items-center gap-1 rounded border px-2 py-1 text-[10px] font-medium transition disabled:opacity-50 ${
                activeGhostStatus?.state === 'needs-login' || activeGhostStatus?.state === 'error'
                  ? 'border-amber-500/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                  : 'border-forge-border bg-forge-elevated text-forge-text hover:border-forge-accent/50'
              }`}
              title="Open official visible Google Chrome (native GPU/VSync) for sign-in, media, or R&D debugging; click Resume Ghost when done"
            >
              <Globe className="h-3 w-3 text-cyan-400" />
              <span>Chrome Login</span>
            </button>
          )}
          {activePlaygroundTabId &&
            onStopGhostTab &&
            activeGhostStatus &&
            activeGhostStatus.state !== 'stopped' && (
              <button
                type="button"
                onClick={() => onStopGhostTab(activePlaygroundTabId)}
                className="flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-2 py-1 text-[10px] text-forge-muted transition hover:border-amber-500/45 hover:text-forge-text"
                title="Stop Ghost Chrome now (0% CPU / RAM — wakes automatically on next prompt)"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
                <span>Sleep</span>
              </button>
            )}
          {activePlaygroundTabId && onSyncGhostTab && (
            <button
              type="button"
              disabled={isGhostSyncing}
              onClick={() => onSyncGhostTab(activePlaygroundTabId)}
              className={`flex items-center gap-1 rounded border px-2 py-1 text-[10px] font-medium transition disabled:opacity-50 ${
                activeGhostStatus?.state === 'logging-in'
                  ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                  : 'border-forge-border bg-forge-elevated text-forge-muted hover:border-forge-accent/50 hover:text-forge-text'
              }`}
              title={
                activeGhostStatus?.state === 'logging-in'
                  ? 'Close official Chrome and return to silent Text-Only Ghost mode'
                  : activeGhostStatus?.errorMessage ||
                    'Re-sync & wake silent Text-Only Ghost Chrome'
              }
            >
              <RefreshCw className={`h-3 w-3 ${isGhostSyncing ? 'animate-spin' : ''}`} />
              <span>
                {activeGhostStatus?.state === 'logging-in'
                  ? 'Resume Ghost'
                  : isGhostSyncing
                    ? 'Syncing'
                    : 'Re-sync'}
              </span>
            </button>
          )}
          {(isWebOrPlayground || tabs.length > 0) && (
            <>
              <button
                type="button"
                onClick={onToggleSplitView}
                className={`flex items-center gap-1 rounded border px-2 py-1 text-[10px] font-medium transition ${
                  liveViewMode === 'split'
                    ? 'border-forge-accent/55 bg-forge-accent-soft text-forge-text'
                    : 'border-forge-border bg-forge-elevated text-forge-text hover:border-forge-accent/50'
                }`}
                title="Show/hide live Web View side-by-side on the right to watch what runs under the hood"
              >
                <PanelRight className={`h-3 w-3 ${liveViewMode === 'split' ? 'text-forge-accent' : ''}`} />
                <span>{liveViewMode === 'split' ? 'Hide Split' : 'Split Web'}</span>
              </button>
              <button
                type="button"
                onClick={onOpenFullLiveView}
                className="flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-2 py-1 text-[10px] text-forge-muted transition hover:border-forge-accent/50 hover:text-forge-text"
                title="Open full Login / Live View for one-time sign-in, CAPTCHA, or F12 selector debugging"
              >
                <Eye className="h-3 w-3 text-forge-accent" />
                <span className="hidden sm:inline">Full View</span>
              </button>
            </>
          )}
          {isWebOrPlayground && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={onCaptureAndStage}
                className="flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-2 py-1 text-[10px] text-forge-text transition hover:border-forge-accent/50 disabled:opacity-40"
                title="Capture latest response & run mcp_action tools"
              >
                <Camera className="h-3 w-3" />
                <span className="hidden lg:inline">Capture</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onPasteAndStage}
                className="flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-2 py-1 text-[10px] text-forge-muted transition hover:text-forge-text disabled:opacity-40"
                title="Parse clipboard text & stage edits"
              >
                <ClipboardPaste className="h-3 w-3" />
                <span className="hidden xl:inline">Paste</span>
              </button>
            </>
          )}
          {messages.length > 0 && (
            <button
              type="button"
              disabled={activeRunning}
              onClick={onClearMessages}
              className="flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-2 py-1 text-[10px] text-forge-muted transition hover:text-forge-text disabled:opacity-40"
              title="Clear unified chat history"
            >
              <Eraser className="h-3 w-3" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {/* Compact Alerts & Status Strip */}
      {(() => {
        const activeTabRecord =
          activeEngine?.kind === 'tab' ? tabs.find((t) => t.id === activeEngine.tabId) ?? null : null
        const showSessionExpiry = Boolean(activeTabRecord?.sessionExpiryWarning)
        const showAlerts =
          showSessionExpiry ||
          limitWarning ||
          allErrors.length > 0 ||
          watching ||
          (busy && apiStatusText) ||
          followUpMarkdown ||
          (activePlaygroundTabId &&
            (activeGhostStatus?.state === 'logging-in' || activeGhostStatus?.state === 'needs-login'))
        if (!showAlerts) return null
        return (
        <div className="shrink-0 space-y-1.5 border-b border-forge-border bg-forge-panel/40 px-3 py-2">
          {showSessionExpiry && activeTabRecord && (
            <div className="flex items-center justify-between gap-2 rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
              <span className="min-w-0">
                Session may have expired (&gt;15 days). Click to re-verify/login via CDP.
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                {onLoginGhostTab && (
                  <button
                    type="button"
                    onClick={() => onLoginGhostTab(activeTabRecord.id)}
                    className="rounded border border-amber-400/45 bg-amber-500/25 px-2.5 py-0.5 text-[10px] font-semibold text-amber-100 hover:bg-amber-500/35"
                  >
                    Verify via CDP
                  </button>
                )}
                {onDismissSessionWarning && (
                  <button
                    type="button"
                    onClick={() => onDismissSessionWarning(activeTabRecord.id)}
                    className="rounded border border-forge-border bg-forge-elevated px-2 py-0.5 text-[10px] text-forge-muted hover:text-forge-text"
                  >
                    Dismiss
                  </button>
                )}
              </div>
            </div>
          )}
          {activePlaygroundTabId && activeGhostStatus?.state === 'logging-in' && onSyncGhostTab && (
            <div className="flex items-center justify-between gap-2 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-200">
              <span className="min-w-0">
                Official Chrome is open (native GPU/VSync). Sign in or debug, then close Chrome or click{' '}
                <strong className="font-semibold">Resume Ghost</strong>.
              </span>
              <button
                type="button"
                onClick={() => onSyncGhostTab(activePlaygroundTabId)}
                className="shrink-0 rounded border border-emerald-400/45 bg-emerald-500/25 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-100 hover:bg-emerald-500/35"
              >
                Resume Ghost
              </button>
            </div>
          )}
          {activePlaygroundTabId && activeGhostStatus?.state === 'needs-login' && onLoginGhostTab && (
            <div className="flex items-center justify-between gap-2 rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
              <span className="min-w-0">
                Google sign-in required for Ghost Chrome. Sign in once using official Chrome:
              </span>
              <button
                type="button"
                onClick={() => onLoginGhostTab(activePlaygroundTabId)}
                className="shrink-0 rounded border border-amber-400/45 bg-amber-500/25 px-2.5 py-0.5 text-[10px] font-semibold text-amber-100 hover:bg-amber-500/35"
              >
                Chrome Login
              </button>
            </div>
          )}
          {limitWarning && (
            <div className="flex items-center justify-between gap-2 rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-300">
              <div className="flex min-w-0 items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Rate limit detected: {limitWarning}</span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={onOpenHandoff}
                  className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-medium hover:bg-amber-500/30"
                >
                  Handoff
                </button>
                <button type="button" onClick={onDismissAlerts} className="opacity-75 hover:opacity-100">
                  <X className="h-3 w-3" />
                </button>
              </div>
            </div>
          )}

          {allErrors.length > 0 && (
            <div className="flex items-start justify-between gap-2 rounded-md border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
              <span className="min-w-0 break-words">{allErrors.join(' · ')}</span>
              <button type="button" onClick={onDismissAlerts} className="shrink-0 opacity-75 hover:opacity-100">
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {(watching || (busy && apiStatusText)) && (
            <div className="flex items-center justify-between gap-2 rounded-md border border-forge-border bg-forge-elevated px-2.5 py-1.5 text-[11px] text-forge-text">
              <div className="flex min-w-0 items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-forge-accent" />
                <span className="truncate">{watching ? watchStatus : apiStatusText}</span>
              </div>
              <button
                type="button"
                onClick={onStop}
                className="flex shrink-0 items-center gap-1 rounded border border-forge-border bg-forge-bg px-2 py-0.5 text-[10px] text-forge-text hover:border-rose-400/50"
              >
                <Square className="h-2.5 w-2.5" />
                <span>Stop</span>
              </button>
            </div>
          )}

          {followUpMarkdown && !watching && (
            <div className="flex items-center justify-between gap-2 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-300">
              <span className="truncate font-medium">
                Tool results ready ({followUpMarkdown.length} chars)
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCopyFollowUp}
                  className="flex items-center gap-1 rounded border border-emerald-500/35 bg-forge-bg/60 px-2 py-0.5 text-[10px]"
                >
                  {copiedFollowUp ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  <span>{copiedFollowUp ? 'Copied' : 'Copy'}</span>
                </button>
                {isWebOrPlayground && (
                  <button
                    type="button"
                    onClick={() => onSendFollowUp(followUpMarkdown, true)}
                    className="rounded bg-emerald-500/25 px-2 py-0.5 text-[10px] font-medium hover:bg-emerald-500/35"
                  >
                    Send Results
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
        )
      })()}

      {/* Native Unified Message Thread */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {messages.length === 0 && !apiStreamingText ? (
          <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center text-center">
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-forge-border bg-forge-panel text-forge-accent shadow-sm">
              {activeEngine?.category === 'api' ? (
                <Zap className="h-5 w-5 text-amber-400" />
              ) : activeEngine?.category === 'playground' ? (
                <FlaskConical className="h-5 w-5 text-cyan-400" />
              ) : activeEngine?.category === 'web-ai' ? (
                <Globe className="h-5 w-5 text-forge-accent" />
              ) : (
                <Sparkles className="h-5 w-5 text-forge-accent" />
              )}
            </div>
            <h2 className="text-sm font-semibold text-forge-text">
              ElixirForge Unified Chat
            </h2>
            <p className="mt-1 max-w-md text-xs leading-relaxed text-forge-muted">
              One clean workspace for <span className="text-forge-text">Web-AI</span>,{' '}
              <span className="text-forge-text">Playgrounds</span>, and{' '}
              <span className="text-forge-text">API Providers</span> — with shared{' '}
              <code className="rounded bg-forge-elevated px-1 py-0.5 text-[10px]">mcp_action</code>{' '}
              tools, Folder Jail, Staging Diff, and Checkpoints.
            </p>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {isWebOrPlayground && (
                <>
                  <button
                    type="button"
                    onClick={onToggleSplitView}
                    className="flex items-center gap-1.5 rounded-md border border-forge-accent/45 bg-forge-accent-soft px-3 py-1.5 text-xs font-medium text-forge-text transition hover:bg-forge-accent/25"
                  >
                    <PanelRight className="h-3.5 w-3.5 text-forge-accent" />
                    <span>{liveViewMode === 'split' ? 'Hide Split Web' : 'Split Web Side-by-Side'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={onOpenFullLiveView}
                    className="flex items-center gap-1.5 rounded-md border border-forge-border bg-forge-elevated px-3 py-1.5 text-xs font-medium text-forge-text transition hover:border-forge-accent/50"
                  >
                    <Eye className="h-3.5 w-3.5 text-forge-accent" />
                    <span>Open Full Login / Live View</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => onAddWebOrPlayground('web-ai')}
                className="flex items-center gap-1.5 rounded-md border border-forge-border bg-forge-panel px-3 py-1.5 text-xs text-forge-muted transition hover:text-forge-text"
              >
                <Globe className="h-3.5 w-3.5" />
                <span>+ Add Web-AI</span>
              </button>
              <button
                type="button"
                onClick={onAddOrManageApi}
                className="flex items-center gap-1.5 rounded-md border border-forge-border bg-forge-panel px-3 py-1.5 text-xs text-forge-muted transition hover:text-forge-text"
              >
                <Zap className="h-3.5 w-3.5" />
                <span>Configure API</span>
              </button>
            </div>

            {!hasWorkspace && (
              <p className="mt-3 rounded border border-forge-border bg-forge-panel/60 px-2.5 py-1 text-[10px] text-forge-muted">
                Tip: Open a folder via File ▸ Open Folder to enable jailed file tools & Staging Diff.
              </p>
            )}
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-3">
            {messages.map((msg) => {
              const isUser = msg.role === 'user'
              return (
                <div
                  key={msg.id}
                  className={`rounded-xl border p-3 text-xs ${
                    isUser
                      ? 'ml-10 border-forge-accent/30 bg-forge-accent-soft'
                      : 'mr-10 border-forge-border bg-forge-panel'
                  }`}
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2 text-[10px] text-forge-muted">
                    <div className="flex items-center gap-1.5">
                      {isUser ? (
                        <User className="h-3 w-3 text-forge-accent" />
                      ) : (
                        <Bot className="h-3 w-3 text-forge-accent" />
                      )}
                      <span className="font-semibold text-forge-text">
                        {isUser ? 'You' : msg.engineLabel || 'Assistant'}
                      </span>
                      {msg.engineCategory && !isUser && (
                        <span className="rounded bg-forge-elevated px-1 py-0.5 font-mono text-[9px] uppercase text-forge-muted">
                          {msg.engineCategory}
                        </span>
                      )}
                    </div>
                    <span>{shortClock(msg.timestamp)}</span>
                  </div>

                  {((msg.contextLabels && msg.contextLabels.length > 0) ||
                    (msg.attachments && msg.attachments.length > 0)) && (
                    <div className="mb-2 flex flex-wrap gap-1">
                      {msg.contextLabels?.map((label) => (
                        <span
                          key={`ctx-${label}`}
                          className="rounded border border-forge-border bg-forge-bg/60 px-1.5 py-0.5 font-mono text-[9px] text-forge-muted"
                        >
                          {label}
                        </span>
                      ))}
                      {msg.attachments?.map((att) => (
                        <span
                          key={`att-${att}`}
                          className="inline-flex items-center gap-1 rounded border border-forge-accent/30 bg-forge-bg/60 px-1.5 py-0.5 font-mono text-[9px] text-forge-text"
                        >
                          <Paperclip className="h-2.5 w-2.5 text-forge-accent" />
                          {att.split('/').pop() || att}
                        </span>
                      ))}
                    </div>
                  )}

                  {msg.content && (
                    <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-forge-text">
                      {msg.content}
                    </pre>
                  )}

                  {((msg.tools && msg.tools.length > 0) ||
                    (msg.staged && msg.staged.length > 0) ||
                    (msg.applied && msg.applied.length > 0)) && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-forge-border/60 pt-2">
                      {msg.tools?.map((t, idx) => (
                        <span
                          key={`tool-${idx}`}
                          className="inline-flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-1.5 py-0.5 text-[10px] text-forge-muted"
                        >
                          <Wrench className="h-2.5 w-2.5 text-forge-accent" />
                          <span>{t}</span>
                        </span>
                      ))}
                      {msg.staged?.map((relPath) => (
                        <button
                          key={`stg-${relPath}`}
                          type="button"
                          onClick={() => onOpenStagedFile(relPath)}
                          className="inline-flex items-center gap-1 rounded border border-indigo-400/35 bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300 hover:bg-indigo-500/25"
                          title="Open in Staging Diff"
                        >
                          <FileDiff className="h-2.5 w-2.5" />
                          <span>Staged: {relPath}</span>
                        </button>
                      ))}
                      {msg.applied?.map((relPath) => (
                        <span
                          key={`app-${relPath}`}
                          className="inline-flex items-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300"
                        >
                          <Check className="h-2.5 w-2.5" />
                          <span>Applied: {relPath}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {msg.limitWarning && (
                    <p className="mt-2 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-300">
                      Limit signal: {msg.limitWarning}
                    </p>
                  )}
                  {msg.error && (
                    <p className="mt-2 rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[10px] text-rose-300">
                      {msg.error}
                    </p>
                  )}
                </div>
              )
            })}

            {apiStreamingText && (
              <div className="mr-10 rounded-xl border border-forge-border bg-forge-panel p-3 text-xs">
                <div className="mb-1.5 flex items-center gap-1.5 text-[10px] text-forge-muted">
                  <Loader2 className="h-3 w-3 animate-spin text-forge-accent" />
                  <span className="font-semibold text-forge-text">
                    {activeEngine?.label || 'API Agent'}
                  </span>
                  <span>streaming…</span>
                </div>
                <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-forge-text">
                  {apiStreamingText}
                </pre>
              </div>
            )}
            <div ref={endRef} />
          </div>
        )}
      </div>

      {/* Unified Composer Bar */}
      <div className="shrink-0 border-t border-forge-border bg-forge-panel/60 px-3 py-2.5">
        <div className="mx-auto max-w-3xl space-y-2">
          {/* Contextual Model / Thinking / Effort / Temperature Controls */}
          {activeEngine && (isApiTarget || adapterControls) && (
            <div ref={controlsBarRef} className="relative flex flex-wrap items-center gap-1.5">
              {/* Model Selector */}
              {(isApiTarget || (adapterControls?.models && adapterControls.models.length > 0)) && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      const next = controlMenuOpen === 'model' ? null : 'model'
                      setControlMenuOpen(next)
                      if (next === 'model' && isApiTarget) void fetchApiModelsIfNeeded()
                    }}
                    className="flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-2 py-0.5 text-[10px] text-forge-text transition hover:border-forge-accent/50"
                    title="Select model for active engine"
                  >
                    <Cpu className="h-3 w-3 text-forge-accent" />
                    <span className="max-w-[140px] truncate font-medium">
                      {activeModelDisplayLabel}
                    </span>
                    <ChevronDown className="h-2.5 w-2.5 text-forge-muted" />
                  </button>
                  {controlMenuOpen === 'model' && (
                    <div className="absolute bottom-full left-0 z-50 mb-1.5 w-64 overflow-hidden rounded-lg border border-forge-border bg-forge-panel shadow-2xl">
                      <div className="border-b border-forge-border px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-forge-muted">
                        Model
                      </div>
                      <div className="max-h-48 overflow-y-auto p-1">
                        {effectiveModels?.map((m) => {
                          const active = (controlValues.model || effectiveModels?.[0]?.id) === m.id
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => {
                                onUpdateControls({ model: m.id }, true)
                                setControlMenuOpen(null)
                              }}
                              className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-[11px] ${
                                active
                                  ? 'bg-forge-accent-soft text-forge-text'
                                  : 'text-forge-muted hover:bg-forge-elevated hover:text-forge-text'
                              }`}
                            >
                              <span className="truncate">{m.label}</span>
                              <div className="flex items-center gap-1">
                                {m.badge && (
                                  <span className="rounded bg-forge-bg px-1 py-0.5 text-[9px]">
                                    {m.badge}
                                  </span>
                                )}
                                {active && <Check className="h-3 w-3 text-forge-accent" />}
                              </div>
                            </button>
                          )
                        })}
                        {isApiTarget && (
                          <div className="space-y-1 p-1">
                            {apiModelsLoading && (
                              <p className="px-1 text-[10px] text-forge-muted">Loading models…</p>
                            )}
                            {apiModelsList.map((mId) => {
                              const active = (controlValues.model || activeApiProviderObj?.model) === mId
                              return (
                                <button
                                  key={mId}
                                  type="button"
                                  onClick={() => {
                                    onUpdateControls({ model: mId }, false)
                                    setControlMenuOpen(null)
                                  }}
                                  className={`flex w-full items-center justify-between rounded px-2 py-1 text-left font-mono text-[10px] ${
                                    active
                                      ? 'bg-forge-accent-soft text-forge-text'
                                      : 'text-forge-muted hover:bg-forge-elevated hover:text-forge-text'
                                  }`}
                                >
                                  <span className="truncate">{mId}</span>
                                  {active && <Check className="h-3 w-3 text-forge-accent" />}
                                </button>
                              )
                            })}
                            <div className="flex gap-1 pt-1">
                              <input
                                type="text"
                                value={customModelInput}
                                onChange={(e) => setCustomModelInput(e.target.value)}
                                placeholder="Custom model id…"
                                className="min-w-0 flex-1 rounded border border-forge-border bg-forge-bg px-1.5 py-0.5 font-mono text-[10px] text-forge-text focus:border-forge-accent/60 focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  if (customModelInput.trim()) {
                                    onUpdateControls({ model: customModelInput.trim() }, false)
                                    setCustomModelInput('')
                                    setControlMenuOpen(null)
                                  }
                                }}
                                className="rounded border border-forge-border bg-forge-elevated px-2 py-0.5 text-[10px] text-forge-text hover:border-forge-accent/50"
                              >
                                Set
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Think Toggle (e.g. ChatGPT) */}
              {adapterControls?.thinkingMode === 'toggle' && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateControls({ thinkingEnabled: !controlValues.thinkingEnabled }, true)
                  }
                  className={`flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] transition ${
                    controlValues.thinkingEnabled
                      ? 'border-forge-accent/55 bg-forge-accent-soft text-forge-text'
                      : 'border-forge-border bg-forge-elevated text-forge-muted hover:text-forge-text'
                  }`}
                  title={`Toggle ${adapterControls.thinkingLabel || 'Think'} mode`}
                >
                  <Brain className="h-3 w-3 text-forge-accent" />
                  <span>
                    {adapterControls.thinkingLabel || 'Think'}:{' '}
                    {controlValues.thinkingEnabled ? 'On' : 'Off'}
                  </span>
                </button>
              )}

              {/* Search Toggle (e.g. DeepSeek Smart Search) */}
              {adapterControls?.supportsSearchToggle && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateControls({ searchEnabled: !controlValues.searchEnabled }, true)
                  }
                  className={`flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] transition ${
                    controlValues.searchEnabled
                      ? 'border-forge-accent/55 bg-forge-accent-soft text-forge-text'
                      : 'border-forge-border bg-forge-elevated text-forge-muted hover:text-forge-text'
                  }`}
                  title={`Toggle ${adapterControls.searchLabel || 'Smart Search'}`}
                >
                  <Globe className="h-3 w-3 text-forge-info" />
                  <span>
                    {adapterControls.searchLabel || 'Smart Search'}:{' '}
                    {controlValues.searchEnabled ? 'On' : 'Off'}
                  </span>
                </button>
              )}

              {/* Effort / Thinking Level Selector (e.g. Claude / AI Studio) */}
              {adapterControls?.thinkingMode === 'levels' &&
                effectiveThinkingLevels &&
                effectiveThinkingLevels.length > 0 && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() =>
                        setControlMenuOpen((v) => (v === 'thinking' ? null : 'thinking'))
                      }
                      className="flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-2 py-0.5 text-[10px] text-forge-text transition hover:border-forge-accent/50"
                      title={`Select ${adapterControls.thinkingLabel || 'Thinking'}`}
                    >
                      <Brain className="h-3 w-3 text-forge-accent" />
                      <span>
                        {adapterControls.thinkingLabel || 'Thinking'}:{' '}
                        <strong>
                          {controlValues.thinkingLevel || effectiveThinkingLevels[0]}
                        </strong>
                      </span>
                      <ChevronDown className="h-2.5 w-2.5 text-forge-muted" />
                    </button>
                    {controlMenuOpen === 'thinking' && (
                      <div className="absolute bottom-full left-0 z-50 mb-1.5 w-44 overflow-hidden rounded-lg border border-forge-border bg-forge-panel p-1 shadow-2xl">
                        {effectiveThinkingLevels.map((lvl) => {
                          const active =
                            (controlValues.thinkingLevel || effectiveThinkingLevels[0]) === lvl
                          return (
                            <button
                              key={lvl}
                              type="button"
                              onClick={() => {
                                onUpdateControls({ thinkingLevel: lvl }, true)
                                setControlMenuOpen(null)
                              }}
                              className={`flex w-full items-center justify-between rounded px-2 py-1 text-left text-[11px] ${
                                active
                                  ? 'bg-forge-accent-soft text-forge-text'
                                  : 'text-forge-muted hover:bg-forge-elevated hover:text-forge-text'
                              }`}
                            >
                              <span>{lvl}</span>
                              {active && <Check className="h-3 w-3 text-forge-accent" />}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}

              {/* Temperature Control (AI Studio + API) */}
              {(isApiTarget || effectiveSupportsTemperature) && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setControlMenuOpen((v) => (v === 'temp' ? null : 'temp'))}
                    className="flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-2 py-0.5 text-[10px] text-forge-text transition hover:border-forge-accent/50"
                    title="Adjust sampling temperature"
                  >
                    <Thermometer className="h-3 w-3 text-amber-400" />
                    <span>
                      Temp:{' '}
                      <strong>
                        {(
                          controlValues.temperature ??
                          adapterControls?.defaultTemperature ??
                          0.7
                        ).toFixed(1)}
                      </strong>
                    </span>
                  </button>
                  {controlMenuOpen === 'temp' && (
                    <div className="absolute bottom-full left-0 z-50 mb-1.5 w-52 rounded-lg border border-forge-border bg-forge-panel p-2.5 shadow-2xl">
                      <div className="mb-1.5 flex items-center justify-between text-[10px] text-forge-muted">
                        <span>Temperature</span>
                        <span className="font-mono text-forge-text">
                          {(
                            controlValues.temperature ??
                            adapterControls?.defaultTemperature ??
                            0.7
                          ).toFixed(1)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={adapterControls?.temperatureMin ?? 0}
                        max={adapterControls?.temperatureMax ?? 2}
                        step={adapterControls?.temperatureStep ?? 0.1}
                        value={
                          controlValues.temperature ??
                          adapterControls?.defaultTemperature ??
                          0.7
                        }
                        onChange={(e) =>
                          onUpdateControls({ temperature: Number(e.target.value) }, !isApiTarget)
                        }
                        className="w-full accent-indigo-400"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* System Prompt Control (AI Studio + API) */}
              {(isApiTarget || adapterControls?.supportsSystemPrompt) && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setControlMenuOpen((v) => (v === 'system' ? null : 'system'))}
                    className={`flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] transition ${
                      controlValues.systemPrompt?.trim()
                        ? 'border-forge-accent/55 bg-forge-accent-soft text-forge-text'
                        : 'border-forge-border bg-forge-elevated text-forge-muted hover:text-forge-text'
                    }`}
                    title="Edit per-engine System Instructions"
                  >
                    <SlidersHorizontal className="h-3 w-3" />
                    <span>System{controlValues.systemPrompt?.trim() ? ' •' : ''}</span>
                  </button>
                  {controlMenuOpen === 'system' && (
                    <div className="absolute bottom-full left-0 z-50 mb-1.5 w-72 rounded-lg border border-forge-border bg-forge-panel p-2.5 shadow-2xl">
                      <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold text-forge-muted">
                        <span>System Instructions</span>
                        {!isApiTarget && (
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateControls({ systemPrompt: controlValues.systemPrompt ?? '' }, true)
                              setControlMenuOpen(null)
                            }}
                            className="rounded border border-forge-border bg-forge-elevated px-1.5 py-0.5 text-[9px] text-forge-text hover:border-forge-accent/50"
                          >
                            Apply Live
                          </button>
                        )}
                      </div>
                      <textarea
                        rows={3}
                        value={controlValues.systemPrompt ?? ''}
                        onChange={(e) => onUpdateControls({ systemPrompt: e.target.value }, false)}
                        placeholder="Optional custom system instructions…"
                        className="w-full resize-none rounded border border-forge-border bg-forge-bg p-1.5 text-[11px] text-forge-text placeholder:text-forge-muted focus:border-forge-accent/60 focus:outline-none"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Context & Attachment Chips */}
          {(selectedItems.length > 0 || attachments.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {includeContext &&
                selectedItems.map(([relPath, range]) => (
                  <span
                    key={`sel-${relPath}`}
                    className="inline-flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-1.5 py-0.5 font-mono text-[10px] text-forge-text"
                  >
                    <span className="max-w-[180px] truncate">{relPath}</span>
                    {range && <span className="text-forge-muted">L{range}</span>}
                    <button
                      type="button"
                      onClick={() => onRemoveContextFile(relPath)}
                      className="text-forge-muted hover:text-forge-text"
                      title="Remove from context"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                ))}
              {attachments.map((relPath) => {
                const dot = relPath.lastIndexOf('.')
                const ext = dot >= 0 ? relPath.slice(dot).toLowerCase() : ''
                const isImg = IMAGE_EXTS.has(ext)
                return (
                  <span
                    key={`att-${relPath}`}
                    className="inline-flex items-center gap-1 rounded border border-forge-accent/40 bg-forge-accent-soft px-1.5 py-0.5 font-mono text-[10px] text-forge-text"
                  >
                    {isImg ? (
                      <ImageIcon className="h-2.5 w-2.5 text-forge-accent" />
                    ) : (
                      <FileText className="h-2.5 w-2.5 text-forge-accent" />
                    )}
                    <span className="max-w-[180px] truncate">{relPath.split('/').pop() || relPath}</span>
                    <button
                      type="button"
                      onClick={() => toggleAttachment(relPath)}
                      className="text-forge-muted hover:text-forge-text"
                      title="Remove attachment"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                )
              })}
            </div>
          )}

          {/* Input Box */}
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void handleSubmit()
              }
            }}
            rows={2}
            disabled={!activeEngine}
            placeholder={
              activeEngine
                ? `Message ${activeEngine.label}… (Enter to send, Shift+Enter for newline)`
                : 'Select or add an AI engine from the dropdown above…'
            }
            className="w-full resize-none rounded-lg border border-forge-border bg-forge-bg px-3 py-2 text-xs text-forge-text placeholder:text-forge-muted focus:border-forge-accent/60 focus:outline-none disabled:opacity-50"
          />

          {/* Bottom Controls Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Workspace File / Image / PDF Attachment Picker */}
              <div ref={attachPopoverRef} className="relative">
                <button
                  type="button"
                  disabled={!hasWorkspace}
                  onClick={() => setAttachOpen((prev) => !prev)}
                  className={`flex items-center gap-1 rounded border px-2 py-1 text-[10px] transition disabled:opacity-40 ${
                    attachments.length > 0
                      ? 'border-forge-accent/50 bg-forge-accent-soft text-forge-text'
                      : 'border-forge-border bg-forge-elevated text-forge-muted hover:text-forge-text'
                  }`}
                  title="Attach workspace TXT, PNG, JPEG, WebP, GIF, PDF, MD, or JSON (≤ 20 MB)"
                >
                  <Paperclip className="h-3 w-3" />
                  <span>Attach{attachments.length > 0 ? ` (${attachments.length})` : ''}</span>
                </button>
                {attachOpen && (
                  <div className="absolute bottom-full left-0 z-50 mb-1.5 w-72 overflow-hidden rounded-lg border border-forge-border bg-forge-panel shadow-2xl">
                    <div className="border-b border-forge-border p-2">
                      <input
                        type="text"
                        value={attachQuery}
                        onChange={(e) => setAttachQuery(e.target.value)}
                        placeholder="Filter workspace files (txt/img/pdf)…"
                        className="w-full rounded border border-forge-border bg-forge-bg px-2 py-1 text-[11px] text-forge-text placeholder:text-forge-muted focus:border-forge-accent/60 focus:outline-none"
                        autoFocus
                      />
                    </div>
                    <div className="max-h-48 overflow-y-auto p-1">
                      {filteredAttachable.length === 0 ? (
                        <p className="p-2 text-center text-[10px] text-forge-muted">
                          No matching TXT, image, PDF, MD, or JSON files found.
                        </p>
                      ) : (
                        filteredAttachable.map((node) => {
                          const checked = attachments.includes(node.relPath)
                          return (
                            <button
                              key={node.relPath}
                              type="button"
                              onClick={() => toggleAttachment(node.relPath)}
                              className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left font-mono text-[10px] ${
                                checked
                                  ? 'bg-forge-accent-soft text-forge-text'
                                  : 'text-forge-muted hover:bg-forge-elevated hover:text-forge-text'
                              }`}
                            >
                              <span className="truncate">{node.relPath}</span>
                              {checked && <Check className="h-3 w-3 shrink-0 text-forge-accent" />}
                            </button>
                          )
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setIncludeContext((v) => !v)}
                className={`rounded border px-2 py-1 text-[10px] transition ${
                  includeContext
                    ? 'border-forge-accent/45 bg-forge-accent-soft text-forge-text'
                    : 'border-forge-border bg-forge-elevated text-forge-muted'
                }`}
              >
                Context ({selectedItems.length})
              </button>

              {isApiTarget ? (
                <button
                  type="button"
                  onClick={() => setIncludeMemory((v) => !v)}
                  className={`rounded border px-2 py-1 text-[10px] transition ${
                    includeMemory
                      ? 'border-forge-accent/45 bg-forge-accent-soft text-forge-text'
                      : 'border-forge-border bg-forge-elevated text-forge-muted'
                  }`}
                >
                  Memory
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setIncludeInstructions((v) => !v)}
                    className={`rounded border px-2 py-1 text-[10px] transition ${
                      includeInstructions
                        ? 'border-forge-accent/45 bg-forge-accent-soft text-forge-text'
                        : 'border-forge-border bg-forge-elevated text-forge-muted'
                    }`}
                    title="Include ElixirForge init rules, git metadata, tree, tools & skills"
                  >
                    Init/Rules
                  </button>
                  <button
                    type="button"
                    onClick={() => setAutoSend((v) => !v)}
                    className={`rounded border px-2 py-1 text-[10px] transition ${
                      autoSend
                        ? 'border-forge-accent/45 bg-forge-accent-soft text-forge-text'
                        : 'border-forge-border bg-forge-elevated text-forge-muted'
                    }`}
                  >
                    Auto-Send
                  </button>
                  <button
                    type="button"
                    onClick={() => setAutoCapture((v) => !v)}
                    className={`rounded border px-2 py-1 text-[10px] transition ${
                      autoCapture
                        ? 'border-forge-accent/45 bg-forge-accent-soft text-forge-text'
                        : 'border-forge-border bg-forge-elevated text-forge-muted'
                    }`}
                  >
                    Auto-Capture
                  </button>
                  <button
                    type="button"
                    onClick={() => setAutoReplyReads((v) => !v)}
                    className={`rounded border px-2 py-1 text-[10px] transition ${
                      autoReplyReads
                        ? 'border-forge-accent/45 bg-forge-accent-soft text-forge-text'
                        : 'border-forge-border bg-forge-elevated text-forge-muted'
                    }`}
                  >
                    Auto-Reply
                  </button>
                </>
              )}
            </div>

            {activeRunning ? (
              <button
                type="button"
                onClick={onStop}
                className="flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/15 px-3 py-1 text-xs font-medium text-rose-300 hover:bg-rose-500/25"
              >
                <Square className="h-3 w-3" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!activeEngine}
                onClick={() => void handleSubmit()}
                className="flex items-center gap-1.5 rounded-md border border-forge-accent/50 bg-forge-accent-soft px-3 py-1 text-xs font-medium text-forge-text transition hover:bg-forge-accent/25 disabled:opacity-40"
              >
                <Send className="h-3 w-3 text-forge-accent" />
                <span>Send</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
