import { useEffect, useRef } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bot,
  Chrome,
  ExternalLink,
  Moon,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  X,
  Zap
} from 'lucide-react'
import type { AccountProfileDto, BrowserTabDto } from '@shared/ipc'
import { GroupBadge, groupTabs } from './GroupBadge'

interface WebTabsPaneProps {
  tabs: BrowserTabDto[]
  profiles?: AccountProfileDto[]
  activeTabId: string | null
  showWebViewport: boolean
  onSelectTab: (tabId: string) => void
  onHibernateTab: (tabId: string) => void
  onCloseTab: (tabId: string) => void
  onEditTab: (tabId: string) => void
  onOpenNewTabModal: () => void
  onReload: (tabId: string) => void
  onBack: (tabId: string) => void
  onForward: (tabId: string) => void
  onOpenExternal: (tabId: string) => void
  onOpenCdpModal: () => void
  onLoginGhostTab?: (tabId: string) => void
  onDismissSessionWarning?: (tabId: string) => void
}

function statusDotClass(status: BrowserTabDto['status']): string {
  switch (status) {
    case 'ready':
      return 'bg-emerald-400'
    case 'loading':
      return 'bg-amber-400 animate-pulse'
    case 'error':
      return 'bg-rose-400'
    default:
      return 'bg-slate-600'
  }
}

export function WebTabStrip({
  tabs,
  profiles,
  onEditTab,
  activeTabId,
  apiChatActive,
  readyApiCount,
  showingOverlay,
  onSelectTab,
  onSelectApiChat,
  onHibernateTab,
  onCloseTab,
  onOpenNewTabModal
}: {
  tabs: BrowserTabDto[]
  profiles: AccountProfileDto[]
  onEditTab: (tabId: string) => void
  activeTabId: string | null
  apiChatActive: boolean
  readyApiCount: number
  showingOverlay: boolean
  onSelectTab: (tabId: string) => void
  onSelectApiChat: () => void
  onHibernateTab: (tabId: string) => void
  onCloseTab: (tabId: string) => void
  onOpenNewTabModal: () => void
}) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-forge-border bg-forge-panel/60 px-2">
      {groupTabs(tabs, profiles)
        .filter((group) => group.tabs.length > 0)
        .map((group) => (
          <div
            key={group.profile?.id ?? 'legacy'}
            className="flex shrink-0 items-center gap-1 border-r border-forge-border pr-1.5"
          >
            <GroupBadge profile={group.profile} />
      {group.tabs.map((tab) => {
        const active = !showingOverlay && !apiChatActive && tab.id === activeTabId
        return (
          <div
            key={tab.id}
            onContextMenu={(e) => {
              e.preventDefault()
              onEditTab(tab.id)
            }}
            className={`group flex shrink-0 items-center gap-1 rounded-t-md px-2 py-1 text-xs transition ${
              active
                ? 'bg-forge-bg text-slate-100 ring-1 ring-forge-border'
                : 'text-slate-400 hover:bg-forge-elevated/60 hover:text-slate-200'
            }`}
          >
            <button
              type="button"
              onClick={() => onSelectTab(tab.id)}
              className="flex items-center gap-1.5"
              title={`${tab.label} (${tab.status}) — Partition: ${tab.partition}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass(tab.status)}`} />
              <Bot className="h-3.5 w-3.5 text-indigo-300" />
              <span>{tab.label}</span>
              {tab.authMode === 'cdp-recommended' && (
                <span className="rounded bg-forge-elevated px-1 text-[9px] text-amber-300">
                  CDP?
                </span>
              )}
            </button>

            {tab.status !== 'hibernated' && (
              <button
                type="button"
                onClick={() => onHibernateTab(tab.id)}
                className="rounded p-0.5 text-slate-500 opacity-70 hover:bg-forge-elevated hover:text-indigo-200 group-hover:opacity-100"
                title="Hibernate tab to free RAM (keeps cookies)"
              >
                <Moon className="h-2.5 w-2.5" />
              </button>
            )}

            <button
              type="button"
              onClick={() => onCloseTab(tab.id)}
              className="rounded p-0.5 text-slate-500 opacity-0 hover:bg-rose-500/20 hover:text-rose-200 group-hover:opacity-100"
              title="Close tab"
            >
              <X className="h-2.5 w-2.5" />
            </button>
          </div>
        )
      })}
          </div>
        ))}

      <button
        type="button"
        onClick={onOpenNewTabModal}
        className="ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-forge-elevated hover:text-slate-100"
        title="Add another account tab or custom web-AI site"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>

      <button
        type="button"
        onClick={onSelectApiChat}
        className={`ml-auto flex shrink-0 items-center gap-1.5 rounded-t-md px-2.5 py-1 text-xs transition ${
          !showingOverlay && apiChatActive
            ? 'bg-forge-bg text-amber-200 ring-1 ring-amber-400/40'
            : 'text-slate-400 hover:bg-forge-elevated/60 hover:text-amber-200'
        }`}
        title="Switch to Free API Fallback Agent (OmniRoute / OpenRouter / Gemini / Groq)"
      >
        <Zap className="h-3 w-3 text-amber-300" />
        <span>API Chat</span>
        {readyApiCount > 0 && (
          <span className="rounded bg-emerald-500/20 px-1 text-[9px] text-emerald-300">
            {readyApiCount}
          </span>
        )}
      </button>
    </div>
  )
}

export default function WebTabsViewport({
  tabs,
  activeTabId,
  profiles = [],
  showWebViewport,
  onSelectTab,
  onHibernateTab,
  onEditTab,
  onOpenNewTabModal,
  onReload,
  onBack,
  onForward,
  onOpenExternal,
  onOpenCdpModal,
  onLoginGhostTab,
  onDismissSessionWarning
}: Omit<WebTabsPaneProps, 'onCloseTab'>) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const activeTab = activeTabId ? tabs.find((t) => t.id === activeTabId) ?? null : null
  const canRenderNativeView =
    showWebViewport && activeTab !== null && activeTab.status !== 'hibernated' && activeTab.status !== 'error'

  useEffect(() => {
    const syncBounds = () => {
      const el = hostRef.current
      if (!el || !canRenderNativeView) {
        void window.elixir.setTabViewport({ x: 0, y: 0, width: 0, height: 0, visible: false })
        return
      }
      const rect = el.getBoundingClientRect()
      void window.elixir.setTabViewport({
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        visible: rect.width > 20 && rect.height > 20
      })
    }

    syncBounds()
    const observer = new ResizeObserver(() => syncBounds())
    if (hostRef.current) observer.observe(hostRef.current)
    window.addEventListener('resize', syncBounds)

    return () => {
      observer.disconnect()
      window.removeEventListener('resize', syncBounds)
      void window.elixir.setTabViewport({ x: 0, y: 0, width: 0, height: 0, visible: false })
    }
  }, [canRenderNativeView, activeTabId])

  if (!activeTab) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
        <p className="text-xs text-slate-400">No AI tabs open.</p>
        <button
          type="button"
          onClick={onOpenNewTabModal}
          className="mt-3 flex items-center gap-1.5 rounded-lg bg-indigo-500/20 px-3 py-1.5 text-xs font-medium text-indigo-200 ring-1 ring-indigo-400/30 hover:bg-indigo-500/30"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Open Web-AI Tab</span>
        </button>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Browser Navigation Toolbar */}
      <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-forge-border bg-forge-panel/40 px-2.5 text-[11px]">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <button
            type="button"
            disabled={!activeTab.canGoBack}
            onClick={() => onBack(activeTab.id)}
            className="rounded p-1 text-slate-400 hover:bg-forge-elevated hover:text-slate-100 disabled:opacity-30"
            title="Back"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!activeTab.canGoForward}
            onClick={() => onForward(activeTab.id)}
            className="rounded p-1 text-slate-400 hover:bg-forge-elevated hover:text-slate-100 disabled:opacity-30"
            title="Forward"
          >
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onReload(activeTab.id)}
            className="rounded p-1 text-slate-400 hover:bg-forge-elevated hover:text-slate-100"
            title="Reload / Wake tab"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${activeTab.status === 'loading' ? 'animate-spin' : ''}`} />
          </button>

          <div className="ml-1 flex min-w-0 flex-1 items-center gap-2 rounded border border-forge-border bg-forge-bg px-2 py-0.5 font-mono text-[10px] text-slate-400">
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass(activeTab.status)}`} />
            <span className="truncate">{activeTab.currentUrl}</span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => onEditTab(activeTab.id)}
            className="flex items-center gap-1 rounded hover:opacity-80"
            title={`Change group or label. Session partition: ${activeTab.partition}`}
          >
            <GroupBadge profile={profiles.find((p) => p.id === activeTab.profileId) ?? null} />
            <Pencil className="h-3 w-3 text-forge-muted" />
          </button>
          {activeTab.status !== 'hibernated' && (
            <button
              type="button"
              onClick={() => onHibernateTab(activeTab.id)}
              className="flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-1.5 py-0.5 text-[10px] text-slate-300 hover:border-indigo-400/40 hover:text-white"
              title="Sleep tab to save RAM"
            >
              <Moon className="h-3 w-3" />
              <span>Sleep</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenCdpModal}
            className="flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-1.5 py-0.5 text-[10px] text-indigo-200 hover:border-indigo-400/40"
            title="Attach real Google Chrome via CDP (recommended for AI Studio)"
          >
            <Chrome className="h-3 w-3" />
            <span>CDP</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenExternal(activeTab.id)}
            className="rounded border border-forge-border bg-forge-elevated p-1 text-slate-400 hover:text-slate-100"
            title="Open in default browser"
          >
            <ExternalLink className="h-3 w-3" />
          </button>
        </div>
      </div>

      {activeTab.sessionExpiryWarning && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
          <span className="min-w-0 truncate">
            Session may have expired (&gt;15 days). Click to re-verify/login via CDP.
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            {onLoginGhostTab && (
              <button
                type="button"
                onClick={() => onLoginGhostTab(activeTab.id)}
                className="rounded border border-amber-400/45 bg-amber-500/25 px-2 py-0.5 text-[10px] font-semibold text-amber-100 hover:bg-amber-500/35"
              >
                Verify via CDP
              </button>
            )}
            {onDismissSessionWarning && (
              <button
                type="button"
                onClick={() => onDismissSessionWarning(activeTab.id)}
                className="rounded border border-forge-border bg-forge-elevated px-2 py-0.5 text-[10px] text-forge-muted hover:text-forge-text"
              >
                Dismiss
              </button>
            )}
          </div>
        </div>
      )}

      {/* Native WebContentsView Mount Area */}
      <div ref={hostRef} className="relative min-h-0 flex-1 bg-[#0b0e14]">
        {activeTab.status === 'hibernated' && (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <div className="max-w-sm rounded-2xl border border-forge-border bg-forge-panel/80 p-6">
              <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-400/25">
                <Moon className="h-5 w-5" />
              </div>
              <h2 className="text-sm font-semibold text-slate-100">{activeTab.label} is Sleeping</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                Hibernated tabs use 0 MB of browser RAM while keeping your login session saved in{' '}
                <span className="font-mono text-[10px] text-slate-300">{activeTab.partition}</span>.
              </p>
              <div className="mt-4 flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => onSelectTab(activeTab.id)}
                  className="flex items-center gap-1.5 rounded-lg bg-indigo-500/25 px-3 py-1.5 text-xs font-medium text-indigo-100 ring-1 ring-indigo-400/35 hover:bg-indigo-500/35"
                >
                  <Power className="h-3.5 w-3.5" />
                  <span>Wake &amp; Load</span>
                </button>
                {activeTab.authMode === 'cdp-recommended' && (
                  <button
                    type="button"
                    onClick={onOpenCdpModal}
                    className="flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25"
                  >
                    <Chrome className="h-3.5 w-3.5" />
                    <span>Real Chrome CDP</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onOpenExternal(activeTab.id)}
                  className="flex items-center gap-1 rounded-lg border border-forge-border bg-forge-elevated px-2.5 py-1.5 text-xs text-slate-300 hover:text-white"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Browser</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab.status === 'error' && (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <div className="max-w-sm rounded-2xl border border-rose-500/30 bg-forge-panel/90 p-6">
              <AlertTriangle className="mx-auto mb-2 h-6 w-6 text-rose-400" />
              <h2 className="text-sm font-semibold text-slate-100">Failed to Load {activeTab.label}</h2>
              <p className="mt-1 text-xs text-rose-200">{activeTab.errorMessage ?? 'Load error'}</p>
              <div className="mt-4 flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => onReload(activeTab.id)}
                  className="rounded-lg bg-indigo-500/25 px-3 py-1.5 text-xs font-medium text-indigo-100 ring-1 ring-indigo-400/35"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => onOpenExternal(activeTab.id)}
                  className="rounded-lg border border-forge-border bg-forge-elevated px-2.5 py-1.5 text-xs text-slate-300"
                >
                  Open in Browser
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
