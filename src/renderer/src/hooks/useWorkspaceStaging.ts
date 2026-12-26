import { useCallback, useEffect, useState } from 'react'
import type {
  CheckpointSummaryDto,
  EditExecutionModeDto,
  MemorySnapshotDto,
  PendingEditDto,
  WorkspaceFileResult,
  WorkspaceTreeResult
} from '@shared/ipc'
import {
  formatRangeToken,
  mergeLineRange,
  removeLineRangeToken,
  type NumericLineRange
} from '../components/FilePreviewPane'

interface UseWorkspaceStagingOptions {
  showNotice: (msg: string) => void
}

export function useWorkspaceStaging({ showNotice }: UseWorkspaceStagingOptions) {
  const [workspace, setWorkspace] = useState<WorkspaceTreeResult | null>(null)
  const [wsLoading, setWsLoading] = useState<boolean>(false)
  const [wsError, setWsError] = useState<string | null>(null)
  const [selectedRanges, setSelectedRanges] = useState<Map<string, string>>(() => new Map())
  const [previewFile, setPreviewFile] = useState<WorkspaceFileResult | null>(null)
  const [previewScrollTarget, setPreviewScrollTarget] = useState<{ line: number; nonce: number } | null>(
    null
  )

  const [pendingEdits, setPendingEdits] = useState<PendingEditDto[]>([])
  const [checkpoints, setCheckpoints] = useState<CheckpointSummaryDto[]>([])
  const [activeEditId, setActiveEditId] = useState<string | null>(null)
  const [stagingBusy, setStagingBusy] = useState<boolean>(false)
  const [stagingError, setStagingError] = useState<string | null>(null)
  const [toolEditMode, setToolEditMode] = useState<EditExecutionModeDto>('stage')

  const [memorySnapshot, setMemorySnapshot] = useState<MemorySnapshotDto | null>(null)
  const [memoryBusy, setMemoryBusy] = useState<boolean>(false)

  useEffect(() => {
    let mounted = true
    window.elixir
      .getToolEditMode()
      .then((mode) => {
        if (mounted) setToolEditMode(mode)
      })
      .catch(() => {})
    return () => {
      mounted = false
    }
  }, [])

  const refreshMemory = useCallback(async () => {
    try {
      const snap = await window.elixir.getMemorySnapshot(30)
      setMemorySnapshot(snap)
    } catch {
      // No workspace open yet.
    }
  }, [])

  const runMemoryOp = useCallback(async (op: () => Promise<MemorySnapshotDto>) => {
    setMemoryBusy(true)
    try {
      const snap = await op()
      setMemorySnapshot(snap)
    } finally {
      setMemoryBusy(false)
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
      setPreviewScrollTarget(jumpToLine ? { line: jumpToLine, nonce: Date.now() } : null)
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

  const handleStageEditorEdit = useCallback(
    async (relPath: string, proposedContent: string): Promise<PendingEditDto | null> => {
      setStagingBusy(true)
      setStagingError(null)
      try {
        const edit = await window.elixir.stageEdit({
          relPath,
          kind: 'modify',
          proposedContent,
          source: 'editor',
          summary: 'Manual edit from Code Editor'
        })
        await refreshStagingAndCheckpoints()
        showNotice(`Staged editor changes for ${relPath}`)
        return edit
      } catch (err: unknown) {
        setStagingError(err instanceof Error ? err.message : 'Failed to stage editor changes.')
        return null
      } finally {
        setStagingBusy(false)
      }
    },
    [refreshStagingAndCheckpoints, showNotice]
  )

  const handleSaveEditorWithCheckpoint = useCallback(
    async (relPath: string, proposedContent: string): Promise<boolean> => {
      setStagingBusy(true)
      setStagingError(null)
      try {
        const edit = await window.elixir.stageEdit({
          relPath,
          kind: 'modify',
          proposedContent,
          source: 'editor',
          summary: 'Saved from Code Editor'
        })
        await window.elixir.acceptStaged([edit.id])
        const refreshed = await window.elixir.readFile(relPath)
        setPreviewFile(refreshed)
        await refreshTree()
        showNotice(`Saved ${relPath} · checkpoint created`)
        return true
      } catch (err: unknown) {
        setStagingError(err instanceof Error ? err.message : 'Failed to save editor changes.')
        await refreshStagingAndCheckpoints()
        return false
      } finally {
        setStagingBusy(false)
      }
    },
    [refreshStagingAndCheckpoints, refreshTree, showNotice]
  )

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

  const activeEdit = activeEditId ? pendingEdits.find((e) => e.id === activeEditId) ?? null : null

  return {
    workspace,
    wsLoading,
    wsError,
    selectedRanges,
    setSelectedRanges,
    previewFile,
    setPreviewFile,
    previewScrollTarget,
    pendingEdits,
    checkpoints,
    activeEditId,
    setActiveEditId,
    activeEdit,
    stagingBusy,
    stagingError,
    toolEditMode,
    memorySnapshot,
    setMemorySnapshot,
    memoryBusy,
    refreshMemory,
    runMemoryOp,
    refreshStagingAndCheckpoints,
    refreshTree,
    handleOpenFolder,
    handleToggleSelect,
    handleAddLineRange,
    handleAddFullFile,
    handleRemoveRangeToken,
    handleRemoveFileFromContext,
    handleCopyContext,
    handlePreviewFile,
    handleStageTestEdit,
    handleStageEditorEdit,
    handleSaveEditorWithCheckpoint,
    handleAcceptIds,
    handleReject,
    handleRejectAll,
    handleRestoreCheckpoint,
    handleToggleEditMode
  }
}
