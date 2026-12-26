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
  ApiChatMessageDto,
  AppInfo,
  BridgeCaptureResultDto,
  BridgeTarget,
  BrowserTabDto,
  CdpTargetDto,
  CheckpointSummaryDto,
  CommandAssessmentDto,
  CreateCustomAdapterInputDto,
  EditExecutionModeDto,
  MemorySnapshotDto,
  PendingEditDto,
  SiteAdapterDto,
  TaskMetaPatchDto,
  TerminalRunResultDto,
  WorkspaceFileResult,
  WorkspaceTreeResult
} from '@shared/ipc'
import ApiChatPane, { type ApiChatDisplayItem } from './components/ApiChatPane'
import BridgeComposer from './components/BridgeComposer'
import CdpAttachModal from './components/CdpAttachModal'
import CommandApprovalModal from './components/CommandApprovalModal'
import FilePreviewPane, {
  formatRangeToken,
  mergeLineRange,
  removeLineRangeToken,
  type NumericLineRange
} from './components/FilePreviewPane'
import HandoffModal from './components/HandoffModal'
import McpModal from './components/McpModal'
import NewTabModal from './components/NewTabModal'
import ProvidersModal from './components/ProvidersModal'
import SharedMemoryPanel from './components/SharedMemoryPanel'
import StagingPane from './components/StagingPane'
import TerminalPane from './components/TerminalPane'
import WebTabsViewport, { WebTabStrip } from './components/WebTabsPane'
import WorkspacePane from './components/WorkspacePane'

const MonacoDiffPane = lazy(() => import('./components/MonacoDiffPane'))

export default function App() {
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const [terminalOpen, setTerminalOpen] = useState<boolean>(false)

  const [workspace, setWorkspace] = useState<WorkspaceTreeResult | null>(null)
  const [wsLoading, setWsLoading] = useState<boolean>(false)
  const [wsError, setWsError] = useState<string | null>(null)
  const [selectedRanges, setSelectedRanges] = useState<Map<string, string>>(() => new Map())
  const [previewFile, setPreviewFile] = useState<WorkspaceFileResult | null>(null)
  const [previewScrollTarget, setPreviewScrollTarget] = useState<{ line: number; nonce: number } | null>(
    null
  )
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

  const [cdpModalOpen, setCdpModalOpen] = useState<boolean>(false)
  const [cdpTarget, setCdpTarget] = useState<{ wsUrl: string; title: string; adapterId: string } | null>(
    null
  )
  const [bridgeBusy, setBridgeBusy] = useState<boolean>(false)
  const [watching, setWatching] = useState<boolean>(false)
  const [watchStatus, setWatchStatus] = useState<string>('')
  const [limitWarning, setLimitWarning] = useState<string | null>(null)
  const [followUpMarkdown, setFollowUpMarkdown] = useState<string>('')
  const [bridgeErrors, setBridgeErrors] = useState<string[]>([])
  const watchSessionRef = useRef<number>(0)

  const [memorySnapshot, setMemorySnapshot] = useState<MemorySnapshotDto | null>(null)
  const [memoryBusy, setMemoryBusy] = useState<boolean>(false)
  const [handoffModalOpen, setHandoffModalOpen] = useState<boolean>(false)
  const [providersModalOpen, setProvidersModalOpen] = useState<boolean>(false)
  const [mcpModalOpen, setMcpModalOpen] = useState<boolean>(false)
  const [connectedMcpCount, setConnectedMcpCount] = useState<number>(0)
  const [readyApiCount, setReadyApiCount] = useState<number>(0)
  const [toolEditMode, setToolEditMode] = useState<EditExecutionModeDto>('stage')
  const [pendingApproval, setPendingApproval] = useState<{
    assessment: CommandAssessmentDto
    cwd: string
    fromAi?: boolean
    callName?: string
    path?: string
    toolArgs?: Record<string, unknown>
  } | null>(null)
  const [approvalBusy, setApprovalBusy] = useState<boolean>(false)
  const [lastTermResult, setLastTermResult] = useState<TerminalRunResultDto | null>(null)
  const [apiChatActive, setApiChatActive] = useState<boolean>(false)
  const [apiDisplayMessages, setApiDisplayMessages] = useState<ApiChatDisplayItem[]>([])
  const [apiHistory, setApiHistory] = useState<ApiChatMessageDto[]>([])
  const [apiBusy, setApiBusy] = useState<boolean>(false)
  const [apiStatusText, setApiStatusText] = useState<string>('')
  const [apiStreamingText, setApiStreamingText] = useState<string>('')
  const [apiErrorText, setApiErrorText] = useState<string | null>(null)
  const activeApiRunIdRef = useRef<string | null>(null)
  const activeApiStepRef = useRef<number>(0)
  const activeApiToolsRef = useRef<string[]>([])
  const activeApiStagedRef = useRef<string[]>([])

  const stopWatching = useCallback(() => {
    watchSessionRef.current += 1
    setWatching(false)
    setWatchStatus('')
  }, [])

  useEffect(() => () => stopWatching(), [stopWatching])

  useEffect(() => {
    let mounted = true
    window.elixir
      .getAppInfo()
      .then((info) => {
        if (mounted) setAppInfo(info)
      })
      .catch(() => {})

    window.elixir
      .getToolEditMode()
      .then((mode) => {
        if (mounted) setToolEditMode(mode)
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

    Promise.all([
      window.elixir.listAdapters(),
      window.elixir.listTabs(),
      window.elixir.listProviders()
    ])
      .then(([adRes, tabSnap, provRes]) => {
        if (!mounted) return
        setAdapters(adRes.adapters)
        setTabs(tabSnap.tabs)
        setActiveTabId(tabSnap.activeTabId)
        const ready = provRes.providers.filter(
          (p) => p.enabled && p.baseUrl.trim() && p.model.trim() && (!p.requiresKey || p.hasApiKey)
        ).length
        setReadyApiCount(ready)
      })
      .catch(() => {})

    const unsub = window.elixir.onTabsStateChanged((snap) => {
      setTabs(snap.tabs)
      setActiveTabId(snap.activeTabId)
    })

    const unsubAgent = window.elixir.onApiAgentEvent((ev) => {
      if (!activeApiRunIdRef.current || ev.runId !== activeApiRunIdRef.current) return
      if (ev.type === 'status') {
        if (ev.step !== activeApiStepRef.current) {
          activeApiStepRef.current = ev.step
          setApiStreamingText('')
        }
        setApiStatusText(ev.text)
      } else if (ev.type === 'delta') {
        setApiStreamingText((prev) => prev + ev.delta)
      } else if (ev.type === 'tool') {
        activeApiToolsRef.current = [...activeApiToolsRef.current, ev.summary]
      } else if (ev.type === 'staged') {
        activeApiStagedRef.current = Array.from(
          new Set([...activeApiStagedRef.current, ...ev.paths])
        )
      } else if (ev.type === 'error') {
        setApiErrorText(ev.message)
      }
    })

    return () => {
      mounted = false
      unsub()
      unsubAgent()
    }
  }, [])

  const showNotice = useCallback((msg: string) => {
    setStatusNotice(msg)
    setTimeout(() => {
      setStatusNotice((curr) => (curr === msg ? null : curr))
    }, 3200)
  }, [])

  const refreshMemory = useCallback(async () => {
    try {
      const snap = await window.elixir.getMemorySnapshot(30)
      setMemorySnapshot(snap)
    } catch {
      // No workspace open yet.
    }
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
      await refreshMemory()
    } catch (err: unknown) {
      setStagingError(err instanceof Error ? err.message : 'Failed to load staging state.')
    }
  }, [refreshMemory])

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
      setSelectedRanges(new Map())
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
    setSelectedRanges((prev) => {
      const next = new Map(prev)
      if (next.has(relPath)) next.delete(relPath)
      else next.set(relPath, '')
      return next
    })
  }, [])

  const handleAddLineRange = useCallback(
    (relPath: string, range: NumericLineRange) => {
      setSelectedRanges((prev) => {
        const next = new Map(prev)
        next.set(relPath, mergeLineRange(next.get(relPath), range))
        return next
      })
      showNotice(`Added ${relPath.split('/').pop() || relPath} L${formatRangeToken(range)} to context`)
    },
    [showNotice]
  )

  const handleAddFullFile = useCallback(
    (relPath: string) => {
      setSelectedRanges((prev) => {
        const next = new Map(prev)
        next.set(relPath, '')
        return next
      })
      showNotice(`Added full file ${relPath.split('/').pop() || relPath} to context`)
    },
    [showNotice]
  )

  const handleRemoveRangeToken = useCallback((relPath: string, token: string) => {
    setSelectedRanges((prev) => {
      const curr = prev.get(relPath)
      if (curr === undefined) return prev
      const updated = removeLineRangeToken(curr, token)
      const next = new Map(prev)
      if (!updated) next.delete(relPath)
      else next.set(relPath, updated)
      return next
    })
  }, [])

  const handleRemoveFileFromContext = useCallback(
    (relPath: string) => {
      setSelectedRanges((prev) => {
        if (!prev.has(relPath)) return prev
        const next = new Map(prev)
        next.delete(relPath)
        return next
      })
      showNotice(`Removed ${relPath.split('/').pop() || relPath} from context`)
    },
    [showNotice]
  )

  const handleCopyContext = useCallback(async () => {
    if (selectedRanges.size === 0) return
    const items = Array.from(selectedRanges.entries()).map(([relPath, lineRange]) => ({
      relPath,
      lineRange: lineRange.trim() || undefined
    }))
    try {
      const bundle = await window.elixir.buildContext(items)
      await navigator.clipboard.writeText(bundle.markdown)
      const skipMsg =
        bundle.skippedFiles.length > 0 ? ` (${bundle.skippedFiles.length} skipped)` : ''
      showNotice(`Copied ${bundle.includedFiles.length} item(s) (~${bundle.totalTokens} tok)${skipMsg}`)
    } catch (err: unknown) {
      setWsError(err instanceof Error ? err.message : 'Failed to build context bundle.')
    }
  }, [selectedRanges, showNotice])

  const handlePreviewFile = useCallback(async (relPath: string, jumpToLine?: number) => {
    setWsError(null)
    try {
      const file = await window.elixir.readFile(relPath)
      setActiveEditId(null)
      setPreviewFile(file)
      setPreviewScrollTarget(
        jumpToLine ? { line: jumpToLine, nonce: Date.now() } : null
      )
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

  const handleSelectTab = useCallback(
    async (tabId: string) => {
      stopWatching()
      setApiChatActive(false)
      setActiveEditId(null)
      setPreviewFile(null)
      setCdpTarget(null)
      const snap = await window.elixir.activateTab(tabId)
      setTabs(snap.tabs)
      setActiveTabId(snap.activeTabId)
    },
    [stopWatching]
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
    const snap = await window.elixir.closeTab(tabId)
    setTabs(snap.tabs)
    setActiveTabId(snap.activeTabId)
  }, [])

  const handleCreateTab = useCallback(
    async (adapterId: string, label?: string) => {
      setTabModalBusy(true)
      setTabModalError(null)
      try {
        setApiChatActive(false)
        setActiveEditId(null)
        setPreviewFile(null)
        setCdpTarget(null)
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
        setCdpTarget(null)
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

  const handleToggleEditMode = useCallback(
    async (mode: EditExecutionModeDto) => {
      try {
        const next = await window.elixir.setToolEditMode(mode)
        setToolEditMode(next)
        showNotice(
          next === 'auto-apply-checkpoint'
            ? 'AI Edit Mode: Auto-Apply with Checkpoint snapshot'
            : 'AI Edit Mode: Review in Staging Diff'
        )
      } catch (err: unknown) {
        showNotice(err instanceof Error ? err.message : 'Failed to update edit mode.')
      }
    },
    [showNotice]
  )

  const applyBridgeCaptureResult = useCallback(
    async (res: BridgeCaptureResultDto) => {
      setLimitWarning(res.limitWarning)
      setFollowUpMarkdown(res.followUpMarkdown)
      setBridgeErrors(res.errors)
      if (res.pendingCommands && res.pendingCommands.length > 0) {
        const first = res.pendingCommands[0]
        setPendingApproval({
          assessment: first.assessment,
          cwd: first.cwd,
          fromAi: true,
          callName: first.callName,
          path: first.path,
          toolArgs: first.toolArgs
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
    [refreshMemory, refreshStagingAndCheckpoints, showNotice]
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
        await applyBridgeCaptureResult(res)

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
    [applyBridgeCaptureResult, showNotice]
  )

  const handleSendPrompt = useCallback(
    async (opts: {
      promptText: string
      includeContext: boolean
      includeInstructions: boolean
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
          includeInstructions: opts.includeInstructions,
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
      await applyBridgeCaptureResult(res)
    } catch (err: unknown) {
      setBridgeErrors([err instanceof Error ? err.message : 'Capture failed.'])
    } finally {
      setBridgeBusy(false)
    }
  }, [applyBridgeCaptureResult, getActiveBridgeTarget, stopWatching])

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
      await applyBridgeCaptureResult(res)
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

  const runMemoryOp = useCallback(async (op: () => Promise<MemorySnapshotDto>) => {
    setMemoryBusy(true)
    try {
      const snap = await op()
      setMemorySnapshot(snap)
    } finally {
      setMemoryBusy(false)
    }
  }, [])

  const activeEdit = activeEditId ? pendingEdits.find((e) => e.id === activeEditId) ?? null : null
  const handleSendApiPrompt = useCallback(
    async (opts: {
      promptText: string
      includeContext: boolean
      includeMemory: boolean
    }): Promise<boolean> => {
      const runId = `run-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`
      activeApiRunIdRef.current = runId
      activeApiStepRef.current = 0
      activeApiToolsRef.current = []
      activeApiStagedRef.current = []
      setApiBusy(true)
      setApiStatusText('Connecting to API fallback chain...')
      setApiStreamingText('')
      setApiErrorText(null)

      const userLabel = opts.promptText.trim() || '(Send selected files)'
      setApiDisplayMessages((prev) => [
        ...prev,
        { id: `${runId}-u`, role: 'user', content: userLabel }
      ])

      try {
        const contextItems = opts.includeContext
          ? Array.from(selectedRanges.entries()).map(([relPath, lineRange]) => ({
              relPath,
              lineRange: lineRange.trim() || undefined
            }))
          : []
        const res = await window.elixir.runApiAgent({
          runId,
          history: apiHistory,
          userPrompt: opts.promptText,
          contextItems,
          includeMemory: opts.includeMemory,
          maxSteps: 4
        })

        if (!res.ok) {
          setApiErrorText(res.error || 'API Agent failed.')
          return false
        }

        setApiHistory((prev) => [...prev, ...res.newMessages])
        setApiDisplayMessages((prev) => [
          ...prev,
          {
            id: `${runId}-a`,
            role: 'assistant',
            content: res.finalContent || '(Empty response)',
            meta: `${res.providerName ?? 'API'} · ${res.model ?? ''}`,
            tools: activeApiToolsRef.current,
            staged: res.stagedPaths,
            error: res.errors.length > 0 ? res.errors.join(' | ') : undefined
          }
        ])
        if (res.appliedPaths && res.appliedPaths.length > 0) {
          await refreshStagingAndCheckpoints()
          showNotice(`API Agent auto-applied ${res.appliedPaths.length} edit(s) with checkpoint`)
        } else if (res.stagedPaths.length > 0) {
          await refreshStagingAndCheckpoints()
          showNotice(`API staged ${res.stagedPaths.length} edit(s) into Staging Diff`)
        } else if (res.readCount > 0 || res.searchCount > 0) {
          await refreshMemory()
        }
        return true
      } catch (err: unknown) {
        setApiErrorText(err instanceof Error ? err.message : 'API Agent request failed.')
        return false
      } finally {
        activeApiRunIdRef.current = null
        setApiBusy(false)
        setApiStatusText('')
        setApiStreamingText('')
      }
    },
    [apiHistory, refreshMemory, refreshStagingAndCheckpoints, selectedRanges, showNotice]
  )

  const handleAbortApiAgent = useCallback(() => {
    const runId = activeApiRunIdRef.current
    if (!runId) return
    void window.elixir.abortApiAgent(runId)
    setApiStatusText('Stopping...')
  }, [])

  const showingOverlay = Boolean(
    activeEdit ||
      previewFile ||
      apiChatActive ||
      newTabModalOpen ||
      cdpModalOpen ||
      handoffModalOpen ||
      providersModalOpen ||
      mcpModalOpen ||
      Boolean(pendingApproval)
  )
  const activeTabObj = activeTabId ? tabs.find((t) => t.id === activeTabId) ?? null : null
  const activeTargetLabel = cdpTarget
    ? `CDP: ${cdpTarget.title.slice(0, 26)}`
    : activeTabObj
      ? `Tab: ${activeTabObj.label}`
      : null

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
    [activeTargetLabel, cdpTarget, handleSendApiPrompt, showNotice, stopWatching]
  )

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
            onClick={() => setProvidersModalOpen(true)}
            className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition ${
              readyApiCount > 0
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
                : 'border-forge-border bg-forge-elevated text-slate-200 hover:border-indigo-400/40 hover:text-white'
            }`}
            title="Configure free-tier OpenAI-compatible API fallback chain (OmniRoute, Gemini, OpenRouter, Groq)"
          >
            <Zap className="h-3.5 w-3.5 text-amber-300" />
            <span>{readyApiCount > 0 ? `API (${readyApiCount})` : 'API Router'}</span>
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
              limitWarning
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
          selectedRanges={selectedRanges}
          onOpenFolder={() => void handleOpenFolder()}
          onRefresh={() => void refreshTree()}
          onToggleSelect={handleToggleSelect}
          onRemoveRangeToken={handleRemoveRangeToken}
          onClearSelection={() => setSelectedRanges(new Map())}
          onCopyContext={() => handleCopyContext()}
          onPreviewFile={(rel, line) => void handlePreviewFile(rel, line)}
          bottomSlot={
            <SharedMemoryPanel
              hasWorkspace={Boolean(workspace)}
              snapshot={memorySnapshot}
              busy={memoryBusy}
              onUpdateMeta={(patch: TaskMetaPatchDto) =>
                runMemoryOp(() => window.elixir.updateMemoryMeta(patch))
              }
              onAddChecklist={(text) => runMemoryOp(() => window.elixir.addChecklistItem(text))}
              onToggleChecklist={(id) => runMemoryOp(() => window.elixir.toggleChecklistItem(id))}
              onRemoveChecklist={(id) => runMemoryOp(() => window.elixir.removeChecklistItem(id))}
              onAddDecision={(text) =>
                runMemoryOp(() => window.elixir.addDecision(text, activeTargetLabel ?? undefined))
              }
              onRemoveDecision={(id) => runMemoryOp(() => window.elixir.removeDecision(id))}
              onReset={() => runMemoryOp(() => window.elixir.resetMemory())}
              onOpenHandoff={() => setHandoffModalOpen(true)}
            />
          }
        />

        {/* Center Panel: Live Isolated Web-AI Tabs / Monaco Diff / Preview */}
        <main className="flex min-w-0 flex-1 flex-col bg-forge-bg">
          <WebTabStrip
            tabs={tabs}
            activeTabId={activeTabId}
            apiChatActive={apiChatActive}
            readyApiCount={readyApiCount}
            showingOverlay={Boolean(activeEdit || previewFile)}
            onSelectTab={(id) => void handleSelectTab(id)}
            onSelectApiChat={() => {
              setActiveEditId(null)
              setPreviewFile(null)
              setApiChatActive(true)
            }}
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
            <FilePreviewPane
              file={previewFile}
              activeRangeSpec={selectedRanges.get(previewFile.relPath)}
              isInContext={selectedRanges.has(previewFile.relPath)}
              scrollToLine={previewScrollTarget}
              onAddLineRange={handleAddLineRange}
              onAddFullFile={handleAddFullFile}
              onRemoveFromContext={handleRemoveFileFromContext}
              onClose={() => setPreviewFile(null)}
            />
          ) : apiChatActive ? (
            <ApiChatPane
              readyApiCount={readyApiCount}
              selectedFileCount={selectedRanges.size}
              hasWorkspace={Boolean(workspace)}
              messages={apiDisplayMessages}
              busy={apiBusy}
              statusText={apiStatusText}
              streamingText={apiStreamingText}
              errorText={apiErrorText}
              onSend={handleSendApiPrompt}
              onAbort={handleAbortApiAgent}
              onClear={() => {
                setApiDisplayMessages([])
                setApiHistory([])
                setApiErrorText(null)
              }}
              onOpenProviders={() => setProvidersModalOpen(true)}
            />
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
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
                onOpenCdpModal={() => setCdpModalOpen(true)}
              />
              <BridgeComposer
                activeTargetLabel={activeTargetLabel}
                isCdpTarget={Boolean(cdpTarget)}
                selectedFileCount={selectedRanges.size}
                busy={bridgeBusy}
                watching={watching}
                watchStatus={watchStatus}
                limitWarning={limitWarning}
                followUpMarkdown={followUpMarkdown}
                bridgeErrors={bridgeErrors}
                onSendPrompt={handleSendPrompt}
                onCaptureAndStage={handleCaptureAndStage}
                onPasteAndStage={handlePasteAndStage}
                onSendFollowUp={handleSendFollowUp}
                onStopWatching={stopWatching}
                onOpenCdpModal={() => setCdpModalOpen(true)}
                onOpenHandoff={() => setHandoffModalOpen(true)}
                onDismissAlerts={() => {
                  setLimitWarning(null)
                  setBridgeErrors([])
                }}
              />
            </div>
          )}
        </main>

        <StagingPane
          hasWorkspace={Boolean(workspace)}
          pending={pendingEdits}
          checkpoints={checkpoints}
          activeEditId={activeEditId}
          busy={stagingBusy}
          error={stagingError}
          editMode={toolEditMode}
          onToggleEditMode={handleToggleEditMode}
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
        <TerminalPane
          hasWorkspace={Boolean(workspace)}
          workspaceRoot={workspace?.rootPath ?? null}
          lastResult={lastTermResult}
          onRequestApproval={(assessment, cwd) => setPendingApproval({ assessment, cwd })}
          onHide={() => setTerminalOpen(false)}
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

      {cdpModalOpen && (
        <CdpAttachModal
          adapters={adapters}
          attachedTarget={cdpTarget}
          onAttach={(target: CdpTargetDto, adapterId: string) => {
            stopWatching()
            setCdpTarget({ wsUrl: target.webSocketDebuggerUrl, title: target.title, adapterId })
            showNotice(`Attached Chrome CDP: ${target.title}`)
          }}
          onDetach={() => {
            stopWatching()
            setCdpTarget(null)
            showNotice('Detached Chrome CDP')
          }}
          onClose={() => setCdpModalOpen(false)}
        />
      )}

      {handoffModalOpen && (
        <HandoffModal
          hasWorkspace={Boolean(workspace)}
          tabs={tabs}
          activeTabId={activeTabId}
          cdpTarget={cdpTarget}
          fromSource={activeTargetLabel}
          readyApiCount={readyApiCount}
          onOpenProviders={() => setProvidersModalOpen(true)}
          onSwitchAndInject={handleSwitchAndInjectHandoff}
          onClose={() => setHandoffModalOpen(false)}
        />
      )}

      {providersModalOpen && (
        <ProvidersModal
          onProvidersChanged={setReadyApiCount}
          onClose={() => setProvidersModalOpen(false)}
        />
      )}

      {mcpModalOpen && (
        <McpModal
          onConnectedCountChanged={setConnectedMcpCount}
          onClose={() => setMcpModalOpen(false)}
        />
      )}

      {pendingApproval && (
        <CommandApprovalModal
          assessment={pendingApproval.assessment}
          cwd={pendingApproval.cwd}
          sourceLabel={
            pendingApproval.fromAi
              ? `AI Tool (${pendingApproval.callName ?? 'execute_command'})`
              : 'Terminal'
          }
          busy={approvalBusy}
          onCancel={() => setPendingApproval(null)}
          onApproveOnce={() => {
            void (async () => {
              setApprovalBusy(true)
              try {
                const { token } = await window.elixir.approveCommandOnce(
                  pendingApproval.assessment.command
                )
                if (pendingApproval.fromAi) {
                  const res = await window.elixir.approveAndExecuteAiCommand({
                    command: pendingApproval.assessment.command,
                    path: pendingApproval.path,
                    approvalToken: token,
                    callName: pendingApproval.callName,
                    toolArgs: pendingApproval.toolArgs
                  })
                  if (res.ok) {
                    setFollowUpMarkdown(res.resultMarkdown)
                    showNotice('AI command executed — result ready in follow-up composer')
                  } else {
                    showNotice(res.error || 'AI command execution failed.')
                  }
                  setPendingApproval(null)
                } else {
                  const res = await window.elixir.runTerminalCommand({
                    runId: `term-apr-${Date.now()}`,
                    command: pendingApproval.assessment.command,
                    approvalToken: token
                  })
                  setLastTermResult(res)
                  setPendingApproval(null)
                }
              } catch (err: unknown) {
                showNotice(err instanceof Error ? err.message : 'Approval failed.')
                setPendingApproval(null)
              } finally {
                setApprovalBusy(false)
              }
            })()
          }}
        />
      )}
    </div>
  )
}
