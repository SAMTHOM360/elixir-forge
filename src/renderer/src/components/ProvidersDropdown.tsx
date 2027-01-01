import { useEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  FlaskConical,
  Globe,
  Pencil,
  Plus,
  Settings2,
  Zap
} from 'lucide-react'
import type {
  AccountProfileDto,
  BrowserTabDto,
  GhostTargetStatusDto,
  ProviderPublicDto
} from '@shared/ipc'
import { GroupBadge } from './GroupBadge'

export type ChatEngineCategory = 'web-ai' | 'playground' | 'api'

export type ChatEngineTarget =
  | {
      category: 'web-ai'
      kind: 'tab'
      tabId: string
      adapterId: string
      label: string
      status: BrowserTabDto['status']
    }
  | {
      category: 'playground'
      kind: 'tab'
      tabId: string
      adapterId: string
      label: string
      status: BrowserTabDto['status']
    }
  | {
      category: 'playground'
      kind: 'cdp'
      wsUrl: string
      adapterId: string
      label: string
    }
  | {
      category: 'api'
      kind: 'api'
      providerId: string | null
      label: string
      model?: string
      ready: boolean
    }

export function classifyAdapterCategory(adapterId: string): 'web-ai' | 'playground' {
  const id = adapterId.toLowerCase()
  if (id === 'ai-studio' || id.includes('playground')) return 'playground'
  return 'web-ai'
}

interface ProvidersDropdownProps {
  tabs: BrowserTabDto[]
  profiles: AccountProfileDto[]
  ghostStatuses?: GhostTargetStatusDto[]
  cdpTarget: { wsUrl: string; title: string; adapterId: string } | null
  providers: ProviderPublicDto[]
  readyApiCount: number
  activeEngine: ChatEngineTarget | null
  onSelectTab: (tabId: string) => void
  onSelectCdp: () => void
  onSelectApi: (providerId: string | null) => void
  onAddWebOrPlayground: (category: 'web-ai' | 'playground') => void
  onEditTab?: (tabId: string) => void
  onManageWeb: () => void
  onManagePlaygrounds: () => void
  onAddOrManageApi: () => void
  onOpenChange?: (open: boolean) => void
}

function statusDotClass(status: BrowserTabDto['status'] | 'cdp' | 'ready' | 'idle'): string {
  if (status === 'ready' || status === 'cdp') return 'bg-emerald-400'
  if (status === 'loading') return 'bg-amber-400'
  if (status === 'error') return 'bg-rose-400'
  return 'bg-forge-muted/60'
}

function isProviderReady(p: ProviderPublicDto): boolean {
  return p.enabled && Boolean(p.baseUrl.trim()) && Boolean(p.model.trim()) && (!p.requiresKey || p.hasApiKey)
}

export default function ProvidersDropdown({
  tabs,
  profiles,
  ghostStatuses = [],
  cdpTarget,
  providers,
  readyApiCount,
  activeEngine,
  onSelectTab,
  onSelectCdp,
  onSelectApi,
  onAddWebOrPlayground,
  onEditTab,
  onManageWeb,
  onManagePlaygrounds,
  onAddOrManageApi,
  onOpenChange
}: ProvidersDropdownProps) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)

  const setOpenState = (next: boolean) => {
    setOpen(next)
    onOpenChange?.(next)
  }

  useEffect(() => {
    if (!open) return
    const handleClickOutside = (ev: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(ev.target as Node)) {
        setOpen(false)
        onOpenChange?.(false)
      }
    }
    const handleKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setOpen(false)
        onOpenChange?.(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKey)
    }
  }, [open, onOpenChange])

  const webTabs = tabs.filter((t) => classifyAdapterCategory(t.adapterId) === 'web-ai')
  const playgroundTabs = tabs.filter((t) => classifyAdapterCategory(t.adapterId) === 'playground')

  const activeTab =
    activeEngine?.kind === 'tab' ? tabs.find((t) => t.id === activeEngine.tabId) ?? null : null
  const profileOf = (tab: BrowserTabDto) => profiles.find((p) => p.id === tab.profileId) ?? null

  const activeIcon =
    activeEngine?.category === 'api' ? (
      <Zap className="h-3.5 w-3.5 text-amber-400" />
    ) : activeEngine?.category === 'playground' ? (
      <FlaskConical className="h-3.5 w-3.5 text-cyan-400" />
    ) : (
      <Globe className="h-3.5 w-3.5 text-forge-accent" />
    )

  const activeDot =
    activeEngine?.category === 'api'
      ? activeEngine.ready
        ? 'ready'
        : 'idle'
      : activeEngine?.kind === 'cdp'
        ? 'cdp'
        : activeEngine?.kind === 'tab'
          ? activeEngine.status
          : 'idle'

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpenState(!open)}
        className="flex max-w-[260px] items-center gap-2 rounded-md border border-forge-border bg-forge-elevated px-2.5 py-1 text-xs font-medium text-forge-text transition hover:border-forge-accent/50"
        title="Switch AI engine (Web-AI, Playgrounds, or API Providers)"
      >
        {activeIcon}
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass(activeDot)}`} />
        <span className="truncate">
          {activeEngine ? activeEngine.label : 'Select AI Engine'}
        </span>
        {activeTab && <GroupBadge profile={profileOf(activeTab)} />}
        <ChevronDown className={`h-3 w-3 shrink-0 text-forge-muted transition ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute left-0 top-full z-50 mt-1.5 w-80 overflow-hidden rounded-lg border border-forge-border bg-forge-panel shadow-2xl">
          {/* Section 1: Web-AI */}
          <div className="border-b border-forge-border p-2">
            <div className="mb-1.5 flex items-center justify-between px-1">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-forge-muted uppercase">
                <Globe className="h-3 w-3 text-forge-accent" />
                <span>Web-AI</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setOpenState(false)
                    onAddWebOrPlayground('web-ai')
                  }}
                  className="flex items-center gap-0.5 rounded border border-forge-border bg-forge-elevated px-1.5 py-0.5 text-[9px] font-medium text-forge-text hover:border-forge-accent/50"
                >
                  <Plus className="h-2.5 w-2.5" />
                  <span>Add</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenState(false)
                    onManageWeb()
                  }}
                  className="flex items-center gap-0.5 rounded border border-forge-border bg-forge-elevated px-1.5 py-0.5 text-[9px] font-medium text-forge-muted hover:text-forge-text"
                >
                  <Settings2 className="h-2.5 w-2.5" />
                  <span>Manage</span>
                </button>
              </div>
            </div>
            {webTabs.length === 0 ? (
              <p className="px-2 py-1.5 text-[11px] text-forge-muted">
                No Web-AI sessions yet (Claude, ChatGPT, DeepSeek, Custom). Click + Add.
              </p>
            ) : (
              <div className="space-y-0.5">
                {webTabs.map((tab) => {
                  const selected = activeEngine?.kind === 'tab' && activeEngine.tabId === tab.id
                  return (
                    <div
                      key={tab.id}
                      className={`group flex w-full items-center gap-1 rounded-md px-1 py-0.5 transition ${
                        selected
                          ? 'bg-forge-accent-soft text-forge-text ring-1 ring-forge-accent/40'
                          : 'text-forge-text/90 hover:bg-forge-elevated'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setOpenState(false)
                          onSelectTab(tab.id)
                        }}
                        className="flex min-w-0 flex-1 items-center justify-between gap-2 px-1 py-1 text-left text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass(tab.status)}`} />
                          <span className="truncate font-medium">{tab.label}</span>
                          <GroupBadge profile={profileOf(tab)} />
                          {tab.sessionExpiryWarning && (
                            <span
                              className="shrink-0 rounded bg-amber-500/20 px-1 py-0.5 font-mono text-[9px] text-amber-300"
                              title="Session may have expired (>15 days). Re-verify/login via CDP."
                            >
                              15d?
                            </span>
                          )}
                          <span className="shrink-0 rounded bg-forge-bg/70 px-1 py-0.5 font-mono text-[9px] text-forge-muted">
                            {tab.status}
                          </span>
                        </div>
                        {selected && <Check className="h-3.5 w-3.5 shrink-0 text-forge-accent" />}
                      </button>
                      {onEditTab && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            setOpenState(false)
                            onEditTab(tab.id)
                          }}
                          title={`Edit ${tab.label} & group`}
                          className="rounded p-1 text-forge-muted opacity-70 hover:bg-forge-bg/60 hover:text-forge-text group-hover:opacity-100"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Section 2: Playgrounds */}
          <div className="border-b border-forge-border p-2">
            <div className="mb-1.5 flex items-center justify-between px-1">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-forge-muted uppercase">
                <FlaskConical className="h-3 w-3 text-cyan-400" />
                <span>Playgrounds</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setOpenState(false)
                    onAddWebOrPlayground('playground')
                  }}
                  className="flex items-center gap-0.5 rounded border border-forge-border bg-forge-elevated px-1.5 py-0.5 text-[9px] font-medium text-forge-text hover:border-forge-accent/50"
                >
                  <Plus className="h-2.5 w-2.5" />
                  <span>Add</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenState(false)
                    onManagePlaygrounds()
                  }}
                  className="flex items-center gap-0.5 rounded border border-forge-border bg-forge-elevated px-1.5 py-0.5 text-[9px] font-medium text-forge-muted hover:text-forge-text"
                >
                  <Settings2 className="h-2.5 w-2.5" />
                  <span>Manage</span>
                </button>
              </div>
            </div>
            {playgroundTabs.length === 0 && !cdpTarget ? (
              <p className="px-2 py-1.5 text-[11px] text-forge-muted">
                No playgrounds attached (AI Studio, CDP). Click + Add or Manage.
              </p>
            ) : (
              <div className="space-y-0.5">
                {cdpTarget && (() => {
                  const selected = activeEngine?.kind === 'cdp'
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenState(false)
                        onSelectCdp()
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition ${
                        selected
                          ? 'bg-forge-accent-soft text-forge-text ring-1 ring-forge-accent/40'
                          : 'text-forge-text/90 hover:bg-forge-elevated'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass('cdp')}`} />
                        <span className="truncate font-medium">{cdpTarget.title}</span>
                        <span className="shrink-0 rounded bg-cyan-500/15 px-1 py-0.5 font-mono text-[9px] text-cyan-300">
                          CDP
                        </span>
                      </div>
                      {selected && <Check className="h-3.5 w-3.5 shrink-0 text-forge-accent" />}
                    </button>
                  )
                })()}
                {playgroundTabs.map((tab) => {
                  const selected = activeEngine?.kind === 'tab' && activeEngine.tabId === tab.id
                  const ghost = ghostStatuses.find((g) => g.accountId === tab.id)
                  const badgeLabel = ghost
                    ? ghost.state === 'ready'
                      ? 'ghost'
                      : ghost.state === 'needs-login'
                        ? 'login'
                        : ghost.state === 'logging-in'
                          ? 'chrome'
                          : ghost.state
                    : tab.status
                  const dotState: BrowserTabDto['status'] | 'cdp' | 'ready' | 'idle' = ghost
                    ? ghost.state === 'ready'
                      ? 'cdp'
                      : ghost.state === 'starting' ||
                          ghost.state === 'syncing' ||
                          ghost.state === 'logging-in'
                        ? 'loading'
                        : ghost.state === 'needs-login' || ghost.state === 'error'
                          ? 'error'
                          : 'idle'
                    : tab.status
                  return (
                    <div
                      key={tab.id}
                      className={`group flex w-full items-center gap-1 rounded-md px-1 py-0.5 transition ${
                        selected
                          ? 'bg-forge-accent-soft text-forge-text ring-1 ring-forge-accent/40'
                          : 'text-forge-text/90 hover:bg-forge-elevated'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setOpenState(false)
                          onSelectTab(tab.id)
                        }}
                        className="flex min-w-0 flex-1 items-center justify-between gap-2 px-1 py-1 text-left text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass(dotState)}`} />
                          <span className="truncate font-medium">{tab.label}</span>
                          <GroupBadge profile={profileOf(tab)} />
                          <span className="shrink-0 rounded bg-forge-bg/70 px-1 py-0.5 font-mono text-[9px] text-forge-muted">
                            {badgeLabel}
                          </span>
                        </div>
                        {selected && <Check className="h-3.5 w-3.5 shrink-0 text-forge-accent" />}
                      </button>
                      {onEditTab && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            setOpenState(false)
                            onEditTab(tab.id)
                          }}
                          title={`Edit ${tab.label} & group`}
                          className="rounded p-1 text-forge-muted opacity-70 hover:bg-forge-bg/60 hover:text-forge-text group-hover:opacity-100"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
            <p className="mt-1 px-2 text-[9px] text-forge-muted">
              Coming soon: Groq Playground, HuggingFace Playground
            </p>
          </div>

          {/* Section 3: API Providers */}
          <div className="max-h-56 overflow-y-auto p-2">
            <div className="mb-1.5 flex items-center justify-between px-1">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-forge-muted uppercase">
                <Zap className="h-3 w-3 text-amber-400" />
                <span>API Providers</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setOpenState(false)
                    onAddOrManageApi()
                  }}
                  className="flex items-center gap-0.5 rounded border border-forge-border bg-forge-elevated px-1.5 py-0.5 text-[9px] font-medium text-forge-text hover:border-forge-accent/50"
                >
                  <Plus className="h-2.5 w-2.5" />
                  <span>Add</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenState(false)
                    onAddOrManageApi()
                  }}
                  className="flex items-center gap-0.5 rounded border border-forge-border bg-forge-elevated px-1.5 py-0.5 text-[9px] font-medium text-forge-muted hover:text-forge-text"
                >
                  <Settings2 className="h-2.5 w-2.5" />
                  <span>Manage</span>
                </button>
              </div>
            </div>
            <div className="space-y-0.5">
              {(() => {
                const selected = activeEngine?.kind === 'api' && activeEngine.providerId === null
                return (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenState(false)
                      onSelectApi(null)
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition ${
                      selected
                        ? 'bg-forge-accent-soft text-forge-text ring-1 ring-forge-accent/40'
                        : 'text-forge-text/90 hover:bg-forge-elevated'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass(readyApiCount > 0 ? 'ready' : 'idle')}`} />
                      <span className="truncate font-medium">Fallback Chain (Auto)</span>
                      <span className="shrink-0 rounded bg-forge-bg/70 px-1 py-0.5 font-mono text-[9px] text-forge-muted">
                        {readyApiCount} ready
                      </span>
                    </div>
                    {selected && <Check className="h-3.5 w-3.5 shrink-0 text-forge-accent" />}
                  </button>
                )
              })()}
              {providers.map((p) => {
                const ready = isProviderReady(p)
                const selected = activeEngine?.kind === 'api' && activeEngine.providerId === p.id
                return (
                  <div
                    key={p.id}
                    className={`group flex w-full items-center gap-1 rounded-md px-1 py-0.5 transition ${
                      selected
                        ? 'bg-forge-accent-soft text-forge-text ring-1 ring-forge-accent/40'
                        : 'text-forge-text/90 hover:bg-forge-elevated'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setOpenState(false)
                        onSelectApi(p.id)
                      }}
                      className="flex min-w-0 flex-1 items-center justify-between gap-2 px-1 py-1 text-left text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass(ready ? 'ready' : 'idle')}`} />
                          <span className="truncate font-medium">{p.name}</span>
                        </div>
                        <p className="truncate pl-3.5 font-mono text-[9px] text-forge-muted">{p.model}</p>
                      </div>
                      {selected && <Check className="h-3.5 w-3.5 shrink-0 text-forge-accent" />}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        setOpenState(false)
                        onAddOrManageApi()
                      }}
                      title={`Edit ${p.name}`}
                      className="rounded p-1 text-forge-muted opacity-70 hover:bg-forge-bg/60 hover:text-forge-text group-hover:opacity-100"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
