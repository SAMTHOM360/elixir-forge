import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AccountProfileDto,
  BridgeCaptureResultDto,
  BridgeTarget,
  BrowserTabDto,
  CommandAssessmentDto,
  CreateCustomAdapterInputDto,
  GhostTargetStatusDto,
  SiteAdapterDto,
  UpdateTabInputDto
} from '@shared/ipc'

export interface PendingAiApprovalPayload {
  assessment: CommandAssessmentDto
  cwd: string
  fromAi?: boolean
  callName?: string
  path?: string
  toolArgs?: Record<string, unknown>
}

interface UseBridgeTabsOptions {
  selectedRanges: Map<string, string>
  showNotice: (msg: string) => void
  refreshStagingAndCheckpoints: () => Promise<void>
  refreshMemory: () => Promise<void>
  onCloseCenterOverlays: () => void
  onLeaveApiChat: () => void
  onPendingCommand: (pending: PendingAiApprovalPayload) => void
  onAssistantCaptured?: (payload: {
    engineLabel: string
    content: string
    staged: string[]
    applied: string[]
    readCount: number
    searchCount: number
    limitWarning: string | null
    errors: string[]
  }) => void
}

export function useBridgeTabs({
  selectedRanges,
  showNotice,
  refreshStagingAndCheckpoints,
  refreshMemory,
  onCloseCenterOverlays,
  onLeaveApiChat,
  onPendingCommand,
  onAssistantCaptured
}: UseBridgeTabsOptions) {
  const [adapters, setAdapters] = useState<SiteAdapterDto[]>([])
  const [tabs, setTabs] = useState<BrowserTabDto[]>([])
  const [profiles, setProfiles] = useState<AccountProfileDto[]>([])
  const [activeTabId, setActiveTabId] = useState<string | null>(null)
  const [newTabModalOpen, setNewTabModalOpen] = useState<boolean>(false)
  const [tabModalBusy, setTabModalBusy] = useState<boolean>(false)
  const [tabModalError, setTabModalError] = useState<string | null>(null)

  const [cdpModalOpen, setCdpModalOpen] = useState<boolean>(false)
  const [cdpTarget, setCdpTarget] = useState<{ wsUrl: string; title: string; adapterId: string } | null>(
    null
  )
  const [ghostStatuses, setGhostStatuses] = useState<GhostTargetStatusDto[]>([])
  const [ghostSyncingTabId, setGhostSyncingTabId] = useState<string | null>(null)
  const [bridgeBusy, setBridgeBusy] = useState<boolean>(false)
  const [watching, setWatching] = useState<boolean>(false)
  const [watchStatus, setWatchStatus] = useState<string>('')
  const [limitWarning, setLimitWarning] = useState<string | null>(null)
  const [followUpMarkdown, setFollowUpMarkdown] = useState<string>('')
  const [bridgeErrors, setBridgeErrors] = useState<string[]>([])
  const watchSessionRef = useRef<number>(0)
  const autoSyncAttemptedRef = useRef<Set<string>>(new Set())

  const stopWatching = useCallback(() => {
    watchSessionRef.current += 1
    setWatching(false)
    setWatchStatus('')
  }, [])

  useEffect(() => () => stopWatching(), [stopWatching])

  useEffect(() => {
    let mounted = true
    Promise.all([
      window.elixir.listAdapters(),
      window.elixir.listTabs(),
      window.elixir.getGhostStatuses()
    ])
      .then(([adRes, tabSnap, ghostList]) => {
        if (!mounted) return
        setAdapters(adRes.adapters)
        setTabs(tabSnap.tabs)
        setProfiles(tabSnap.profiles ?? [])
        setActiveTabId(tabSnap.activeTabId)
        setGhostStatuses(ghostList)
      })
      .catch(() => {})

    const unsub = window.elixir.onTabsStateChanged((snap) => {
      setTabs(snap.tabs)
      if (snap.profiles) setProfiles(snap.profiles)
      setActiveTabId(snap.activeTabId)
    })
    const unsubGhost = window.elixir.onGhostStateChanged((list) => {
      setGhostStatuses(list)
    })

    return () => {
      mounted = false
      unsub()
      unsubGhost()
    }
  }, [])

  const handleSelectTab = useCallback(
    async (tabId: string) => {
      stopWatching()
      onLeaveApiChat()
      onCloseCenterOverlays()
      setCdpTarget(null)
      const snap = await window.elixir.activateTab(tabId)
      setTabs(snap.tabs)
      setActiveTabId(snap.activeTabId)

      const selected = snap.tabs.find((t) => t.id === tabId)
      const isPlayground =
        selected &&
        (selected.adapterId.toLowerCase() === 'ai-studio' ||
          selected.adapterId.toLowerCase().includes('playground'))
      if (isPlayground && !autoSyncAttemptedRef.current.has(tabId)) {
        const currentGhost = ghostStatuses.find((g) => g.accountId === tabId)
        const busyOrReady =
          currentGhost &&
          (currentGhost.state === 'ready' ||
            currentGhost.state === 'starting' ||
            currentGhost.state === 'syncing' ||
            currentGhost.state === 'logging-in')
        if (!busyOrReady) {
          autoSyncAttemptedRef.current.add(tabId)
          void (async () => {
            setGhostSyncingTabId(tabId)
            try {
              const status = await window.elixir.syncGhostTab(tabId)
              setGhostStatuses((prev) => {
                const rest = prev.filter((item) => item.accountId !== status.accountId)
                return [...rest, status]
              })
              if (status.state === 'needs-login') {
                const loginStatus = await window.elixir.loginGhostTab(tabId)
                setGhostStatuses((prev) => {
                  const rest = prev.filter((item) => item.accountId !== loginStatus.accountId)
                  return [...rest, loginStatus]
                })
                if (loginStatus.state === 'logging-in') {
                  showNotice(
                    'Official Chrome opened for login — it will auto-sync & close once signed in'
                  )
                }
              } else if (status.state === 'ready') {
                showNotice(`Ghost Chrome ready (${status.syncedCookieCount ?? 0} synced cookies)`)
              }
            } catch {
              // User can still trigger Chrome Login / Re-sync manually.
            } finally {
              setGhostSyncingTabId((curr) => (curr === tabId ? null : curr))
            }
          })()
        }
      }
    },
    [ghostStatuses, onCloseCenterOverlays, onLeaveApiChat, showNotice, stopWatching]
  )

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
    autoSyncAttemptedRef.current.delete(tabId)
    const snap = await window.elixir.closeTab(tabId)
    setTabs(snap.tabs)
    setActiveTabId(snap.activeTabId)
  }, [])

  const handleDismissSessionWarning = useCallback(async (tabId: string) => {
    const snap = await window.elixir.dismissSessionWarning(tabId)
    setTabs(snap.tabs)
    if (snap.profiles) setProfiles(snap.profiles)
    setActiveTabId(snap.activeTabId)
  }, [])

  const handleSyncGhostTab = useCallback(
    async (tabId: string): Promise<GhostTargetStatusDto | null> => {
      setGhostSyncingTabId(tabId)
      setBridgeErrors([])
      try {
        const status = await window.elixir.syncGhostTab(tabId)
        setGhostStatuses((prev) => {
          const rest = prev.filter((item) => item.accountId !== status.accountId)
          return [...rest, status]
        })
        if (status.state === 'ready') {
          showNotice(`Ghost Chrome ready (${status.syncedCookieCount ?? 0} synced cookies)`)
        } else if (status.state === 'needs-login') {
          showNotice('Click Chrome Login / Debug to sign into Google natively')
          setBridgeErrors([status.errorMessage || 'Google sign-in required for Ghost Chrome.'])
        } else if (status.errorMessage) {
          setBridgeErrors([status.errorMessage])
        }
        return status
      } catch (err: unknown) {
        setBridgeErrors([err instanceof Error ? err.message : 'Ghost Chrome cookie sync failed.'])
        return null
      } finally {
        setGhostSyncingTabId(null)
      }
    },
    [showNotice]
  )

  const handleLoginGhostTab = useCallback(
    async (tabId: string): Promise<GhostTargetStatusDto | null> => {
      setBridgeErrors([])
      try {
        const status = await window.elixir.loginGhostTab(tabId)
        setGhostStatuses((prev) => {
          const rest = prev.filter((item) => item.accountId !== status.accountId)
          return [...rest, status]
        })
        if (status.state === 'logging-in') {
          showNotice('Official Chrome opened (native GPU/VSync). Click Resume Ghost when done')
        } else if (status.errorMessage) {
          setBridgeErrors([status.errorMessage])
        }
        return status
      } catch (err: unknown) {
        setBridgeErrors([err instanceof Error ? err.message : 'Failed to open Chrome Login / Debug window.'])
        return null
      }
    },
    [showNotice]
  )

  const handleStopGhostTab = useCallback(
    async (tabId: string): Promise<void> => {
      stopWatching()
      try {
        const updated = await window.elixir.stopGhostTab(tabId)
        setGhostStatuses(updated)
        showNotice('Ghost Chrome sleeping (0% CPU — wakes automatically on next prompt)')
      } catch (err: unknown) {
        setBridgeErrors([err instanceof Error ? err.message : 'Failed to stop Ghost Chrome.'])
      }
    },
    [showNotice, stopWatching]
  )

  const handleCreateTab = useCallback(
    async (adapterId: string, label?: string, profileId?: string) => {
      setTabModalBusy(true)
      setTabModalError(null)
      try {
        onLeaveApiChat()
        onCloseCenterOverlays()
        setCdpTarget(null)
        const snap = await window.elixir.createTab({ adapterId, label, profileId })
        setTabs(snap.tabs)
        if (snap.profiles) setProfiles(snap.profiles)
        setActiveTabId(snap.activeTabId)
        setNewTabModalOpen(false)
      } catch (err: unknown) {
        setTabModalError(err instanceof Error ? err.message : 'Failed to create tab.')
      } finally {
        setTabModalBusy(false)
      }
    },
    [onCloseCenterOverlays, onLeaveApiChat]
  )

  const handleCreateProfile = useCallback(
    async (label: string): Promise<AccountProfileDto | null> => {
      try {
        const snap = await window.elixir.createProfile(label)
        setTabs(snap.tabs)
        if (snap.profiles) setProfiles(snap.profiles)
        setActiveTabId(snap.activeTabId)
        const created = snap.profiles?.[snap.profiles.length - 1] ?? null
        if (created) showNotice(`Created profile ${created.label}`)
        return created
      } catch (err: unknown) {
        setTabModalError(err instanceof Error ? err.message : 'Failed to create profile.')
        return null
      }
    },
    [showNotice]
  )

  const handleDeleteProfile = useCallback(
    async (profileId: string): Promise<void> => {
      try {
        const snap = await window.elixir.deleteProfile(profileId)
        setTabs(snap.tabs)
        if (snap.profiles) setProfiles(snap.profiles)
        setActiveTabId(snap.activeTabId)
        setTabModalError(null)
        showNotice('Group and all its tabs/data deleted')
      } catch (err: unknown) {
        setTabModalError(err instanceof Error ? err.message : 'Failed to delete group.')
      }
    },
    [showNotice]
  )

  const handleRenameProfile = useCallback(
    async (profileId: string, label: string): Promise<boolean> => {
      try {
        const snap = await window.elixir.renameProfile(profileId, label)
        setProfiles(snap.profiles)
        setTabModalError(null)
        showNotice('Group renamed')
        return true
      } catch (err: unknown) {
        setTabModalError(err instanceof Error ? err.message : 'Failed to rename group.')
        return false
      }
    },
    [showNotice]
  )

  const handleUpdateTab = useCallback(
    async (input: UpdateTabInputDto): Promise<boolean> => {
      try {
        if (input.profileId) {
          stopWatching()
          autoSyncAttemptedRef.current.delete(input.tabId)
        }
        const snap = await window.elixir.updateTab(input)
        setTabs(snap.tabs)
        setProfiles(snap.profiles)
        setActiveTabId(snap.activeTabId)
        setTabModalError(null)
        showNotice('Tab updated')
        return true
      } catch (err: unknown) {
        setTabModalError(err instanceof Error ? err.message : 'Failed to update tab.')
        return false
      }
    },
    [showNotice, stopWatching]
  )

  const handleCreateCustomSite = useCallback(
    async (input: CreateCustomAdapterInputDto, label?: string, profileId?: string) => {
      setTabModalBusy(true)
      setTabModalError(null)
      try {
        const saved = await window.elixir.saveCustomAdapter(input)
        const adRes = await window.elixir.listAdapters()
        setAdapters(adRes.adapters)
        onCloseCenterOverlays()
        setCdpTarget(null)
        const snap = await window.elixir.createTab({ adapterId: saved.id, label, profileId })
        setTabs(snap.tabs)
        if (snap.profiles) setProfiles(snap.profiles)
        setActiveTabId(snap.activeTabId)
        setNewTabModalOpen(false)
        showNotice(`Added custom adapter: ${saved.name}`)
      } catch (err: unknown) {
        setTabModalError(err instanceof Error ? err.message : 'Failed to save custom site.')
      } finally {
        setTabModalBusy(false)
      }
    },
    [onCloseCenterOverlays, showNotice]
  )

  const getActiveBridgeTarget = useCallback((): BridgeTarget | null => {
    if (cdpTarget) {
      return {
        kind: 'cdp',
        wsUrl: cdpTarget.wsUrl,
        adapterId: cdpTarget.adapterId,
        label: cdpTarget.title
      }
    }
    if (activeTabId) {
      return { kind: 'tab', tabId: activeTabId }
    }
    return null
  }, [activeTabId, cdpTarget])

  const applyBridgeCaptureResult = useCallback(
    async (res: BridgeCaptureResultDto, engineLabel = 'Web-AI') => {
      setLimitWarning(res.limitWarning)
      setFollowUpMarkdown(res.followUpMarkdown)
      setBridgeErrors(res.errors)
      if (res.pendingCommands && res.pendingCommands.length > 0) {
        const first = res.pendingCommands[0]
        onPendingCommand({
          assessment: first.assessment,
          cwd: first.cwd,
          fromAi: true,
          callName: first.callName,
          path: first.path,
          toolArgs: first.toolArgs
        })
      }
      const hasMeaningfulCapture =
        Boolean(res.responseText?.trim()) ||
        res.stagedPaths.length > 0 ||
        Boolean(res.appliedPaths?.length) ||
        res.readCount > 0 ||
        res.searchCount > 0 ||
        Boolean(res.limitWarning) ||
        res.errors.length > 0
      if (hasMeaningfulCapture) {
        onAssistantCaptured?.({
          engineLabel,
          content: res.responseText?.trim() || '',
          staged: res.stagedPaths,
          applied: res.appliedPaths ?? [],
          readCount: res.readCount,
          searchCount: res.searchCount,
          limitWarning: res.limitWarning,
          errors: res.errors
        })
      }
      if (res.appliedPaths && res.appliedPaths.length > 0) {
        await refreshStagingAndCheckpoints()
        showNotice(`Auto-applied ${res.appliedPaths.length} edit(s) with checkpoint snapshot`)
      } else if (res.stagedPaths.length > 0) {
        await refreshStagingAndCheckpoints()
        showNotice(`Staged ${res.stagedPaths.length} edit(s) into Staging Diff`)
      } else if (res.readCount > 0 || res.searchCount > 0) {
        await refreshMemory()
        showNotice(`Executed ${res.readCount} read(s), ${res.searchCount} search(es)`)
      } else if (res.followUpMarkdown) {
        await refreshMemory()
        showNotice('Executed AI tool action(s) — results ready in follow-up composer')
      } else if (res.limitWarning) {
        await refreshMemory()
      } else if (res.errors.length === 0 && (!res.pendingCommands || res.pendingCommands.length === 0)) {
        showNotice(
          res.isGenerating
            ? 'AI still generating — try Capture again in a moment'
            : 'No tool actions or edits found in current response'
        )
      }
    },
    [onAssistantCaptured, onPendingCommand, refreshMemory, refreshStagingAndCheckpoints, showNotice]
  )

  const watchAndCapture = useCallback(
    async (
      target: BridgeTarget,
      baselineDigest: string,
      autoReplyReads: boolean,
      hopCount = 0
    ) => {
      const sessionId = ++watchSessionRef.current
      setWatching(true)
      setWatchStatus(
        hopCount > 0
          ? `Watching AI reply after auto-context (hop ${hopCount}/3)...`
          : 'Watching AI response — will Capture & Stage when done...'
      )

      const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

      try {
        await sleep(1200)
        let sawGenerating = false
        let prevIdleDigest: string | null = null
        let settled = false

        for (let tick = 0; tick < 75; tick += 1) {
          if (watchSessionRef.current !== sessionId) return
          let peek: BridgeCaptureResultDto
          try {
            peek = await window.elixir.captureFromTarget(target, { statusOnly: true })
          } catch {
            await sleep(1500)
            continue
          }
          if (watchSessionRef.current !== sessionId) return

          if (peek.limitWarning) {
            setLimitWarning(peek.limitWarning)
            showNotice('Rate-limit warning detected — stopped watching')
            return
          }

          if (peek.isGenerating) {
            sawGenerating = true
            prevIdleDigest = null
            setWatchStatus('AI is generating — waiting to Capture & Stage...')
          } else {
            const digest = peek.responseDigest ?? ''
            const changed = sawGenerating || (Boolean(digest) && digest !== baselineDigest)
            if (changed) {
              if (prevIdleDigest !== null && prevIdleDigest === digest) {
                settled = true
                break
              }
              prevIdleDigest = digest
              setWatchStatus('Response settled — verifying completion...')
            }
          }
          await sleep(1200)
        }

        if (watchSessionRef.current !== sessionId) return
        if (!settled) {
          showNotice('Watch timed out — click Capture & Stage manually if ready')
          return
        }

        setWatchStatus('Capturing & staging response...')
        const res = await window.elixir.captureFromTarget(target)
        if (watchSessionRef.current !== sessionId) return
        const targetLabel =
          target.kind === 'cdp'
            ? target.label || `CDP: ${target.adapterId}`
            : tabs.find((t) => t.id === target.tabId)?.label || 'Web-AI'
        await applyBridgeCaptureResult(res, targetLabel)

        if (
          autoReplyReads &&
          hopCount < 3 &&
          res.followUpMarkdown &&
          res.stagedPaths.length === 0 &&
          res.errors.length === 0 &&
          !res.limitWarning
        ) {
          const nextHop = hopCount + 1
          setWatchStatus(`Auto-sending requested workspace results (${nextHop}/3)...`)
          const nextBaseline = res.responseDigest ?? ''
          const sendRes = await window.elixir.sendPromptToTarget({
            target,
            promptText: `Here are the requested workspace results:\n\n${res.followUpMarkdown}`,
            contextItems: [],
            includeInstructions: false,
            autoSend: true
          })
          if (watchSessionRef.current !== sessionId) return
          if (sendRes.ok && sendRes.sent) {
            setFollowUpMarkdown('')
            showNotice(`Auto-sent read/search results (${nextHop}/3)`)
            await watchAndCapture(target, nextBaseline, autoReplyReads, nextHop)
            return
          }
        }
      } finally {
        if (watchSessionRef.current === sessionId) {
          setWatching(false)
          setWatchStatus('')
        }
      }
    },
    [applyBridgeCaptureResult, showNotice, tabs]
  )

  const handleSendPrompt = useCallback(
    async (opts: {
      promptText: string
      includeContext: boolean
      includeInstructions: boolean
      attachmentPaths?: string[]
      autoSend: boolean
      autoCapture?: boolean
      autoReplyReads?: boolean
    }): Promise<boolean> => {
      const target = getActiveBridgeTarget()
      if (!target) return false
      stopWatching()
      setBridgeBusy(true)
      setBridgeErrors([])
      try {
        let baselineDigest = ''
        if (opts.autoSend && opts.autoCapture) {
          const pre = await window.elixir
            .captureFromTarget(target, { statusOnly: true })
            .catch(() => null)
          baselineDigest = pre?.responseDigest ?? ''
        }

        const contextItems = opts.includeContext
          ? Array.from(selectedRanges.entries()).map(([relPath, lineRange]) => ({
              relPath,
              lineRange: lineRange.trim() || undefined
            }))
          : []
        const res = await window.elixir.sendPromptToTarget({
          target,
          promptText: opts.promptText,
          contextItems,
          attachmentPaths: opts.attachmentPaths,
          includeInstructions: opts.includeInstructions,
          includeInit: opts.includeInstructions,
          autoSend: opts.autoSend
        })
        if (!res.ok) {
          setBridgeErrors([res.reason || 'Failed to inject prompt into page.'])
          return false
        }
        showNotice(res.sent ? `Sent ${res.charCount} chars to AI` : `Injected ${res.charCount} chars`)
        if (res.reason) setBridgeErrors([res.reason])

        if (res.sent && opts.autoCapture) {
          void watchAndCapture(target, baselineDigest, Boolean(opts.autoReplyReads), 0)
        }
        return true
      } catch (err: unknown) {
        setBridgeErrors([err instanceof Error ? err.message : 'Prompt injection failed.'])
        return false
      } finally {
        setBridgeBusy(false)
      }
    },
    [getActiveBridgeTarget, selectedRanges, showNotice, stopWatching, watchAndCapture]
  )

  const handleCaptureAndStage = useCallback(async () => {
    const target = getActiveBridgeTarget()
    if (!target) return
    stopWatching()
    setBridgeBusy(true)
    setBridgeErrors([])
    try {
      const res = await window.elixir.captureFromTarget(target)
      const targetLabel =
        target.kind === 'cdp'
          ? target.label || `CDP: ${target.adapterId}`
          : tabs.find((t) => t.id === target.tabId)?.label || 'Web-AI'
      await applyBridgeCaptureResult(res, targetLabel)
    } catch (err: unknown) {
      setBridgeErrors([err instanceof Error ? err.message : 'Capture failed.'])
    } finally {
      setBridgeBusy(false)
    }
  }, [applyBridgeCaptureResult, getActiveBridgeTarget, stopWatching, tabs])

  const handlePasteAndStage = useCallback(async () => {
    setBridgeBusy(true)
    setBridgeErrors([])
    try {
      const clip = await navigator.clipboard.readText()
      if (!clip.trim()) {
        setBridgeErrors(['Clipboard is empty.'])
        return
      }
      const res = await window.elixir.parseTextAndStage(clip, 'clipboard')
      await applyBridgeCaptureResult({ ...res, responseText: clip }, 'Clipboard')
    } catch (err: unknown) {
      setBridgeErrors([err instanceof Error ? err.message : 'Failed to parse clipboard.'])
    } finally {
      setBridgeBusy(false)
    }
  }, [applyBridgeCaptureResult])

  const handleSendFollowUp = useCallback(
    async (markdown: string, autoSend: boolean) => {
      const ok = await handleSendPrompt({
        promptText: `Here are the requested workspace results:\n\n${markdown}`,
        includeContext: false,
        includeInstructions: false,
        autoSend,
        autoCapture: autoSend,
        autoReplyReads: false
      })
      if (ok) setFollowUpMarkdown('')
    },
    [handleSendPrompt]
  )

  const activeTabObj = activeTabId ? tabs.find((t) => t.id === activeTabId) ?? null : null
  const activeTargetLabel = cdpTarget
    ? `CDP: ${cdpTarget.title.slice(0, 26)}`
    : activeTabObj
      ? `Tab: ${activeTabObj.label}`
      : null

  return {
    adapters,
    tabs,
    setTabs,
    activeTabId,
    setActiveTabId,
    activeTabObj,
    activeTargetLabel,
    newTabModalOpen,
    setNewTabModalOpen,
    tabModalBusy,
    tabModalError,
    setTabModalError,
    cdpModalOpen,
    setCdpModalOpen,
    cdpTarget,
    setCdpTarget,
    profiles,
    ghostStatuses,
    ghostSyncingTabId,
    handleSyncGhostTab,
    handleLoginGhostTab,
    handleStopGhostTab,
    bridgeBusy,
    watching,
    watchStatus,
    limitWarning,
    setLimitWarning,
    followUpMarkdown,
    setFollowUpMarkdown,
    bridgeErrors,
    setBridgeErrors,
    stopWatching,
    handleSelectTab,
    handleHibernateTab,
    handleCloseTab,
    handleDismissSessionWarning,
    handleCreateTab,
    handleCreateProfile,
    handleDeleteProfile,
    handleRenameProfile,
    handleUpdateTab,
    handleCreateCustomSite,
    handleSendPrompt,
    handleCaptureAndStage,
    handlePasteAndStage,
    handleSendFollowUp
  }
}
