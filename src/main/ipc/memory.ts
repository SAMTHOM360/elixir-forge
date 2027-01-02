import { ipcMain } from 'electron'
import { realpath } from 'node:fs/promises'
import path from 'node:path'
import type { ElixirBrain } from 'elixir-brain'
import { buildHandoffBrief } from '@core/handoff-brief'
import { BrainMemoryStore, type MemoryStore } from '@core/memory-store'
import {
  IPC_CHANNELS,
  type BrainCompileContextInputDto,
  type BrainCompiledContextDto,
  type BrainCreateTaskInputDto,
  type BrainEventDto,
  type BrainEventStreamDto,
  type BrainFactConflictDto,
  type BrainFactDto,
  type BrainFileEditorKindDto,
  type BrainFreshnessDto,
  type BrainFreshnessEntryDto,
  type BrainListEventsOptionsDto,
  type BrainListFactsOptionsDto,
  type BrainRecordEventInputDto,
  type BrainRecordFactInputDto,
  type BrainRepoMapDto,
  type BrainRepoMapOptionsDto,
  type BrainSummaryDto,
  type BrainTaskDto,
  type BrainTaskStatusDto,
  type HandoffBriefDto,
  type HandoffBriefRequestDto,
  type MemoryEventKindDto,
  type MemorySnapshotDto,
  type TaskMetaPatchDto
} from '@shared/ipc'
import { getSharedBrainManager } from '../brain-manager'
import { createStandaloneElixirBrain } from '../wasm-paths'
import { getSharedStagingQueue } from './staging'
import { getActiveWorkspaceRoot } from './workspace'

const store = new BrainMemoryStore({
  resolveBrain: async (rootReal) => {
    const mgr = getSharedBrainManager()
    if (!mgr) return null
    const active = mgr.getActiveBrain()
    if (active && active.isOpen() && mgr.getActiveWorkspaceRoot() === rootReal) {
      return active
    }
    const activeWs = getActiveWorkspaceRoot()
    if (activeWs) {
      const activeWsReal = await realpath(activeWs).catch(() => path.resolve(activeWs))
      if (activeWsReal === rootReal) {
        await mgr.openWorkspace(rootReal)
        return mgr.getActiveBrain()
      }
    }
    return null
  },
  createBrain: (rootReal) => createStandaloneElixirBrain(rootReal)
})

export function getSharedMemoryStore(): MemoryStore {
  return store
}

function requireRoot(): string {
  const root = getActiveWorkspaceRoot()
  if (!root) {
    throw new Error('No workspace folder is currently open.')
  }
  return root
}

async function requireOpenBrain(): Promise<ElixirBrain> {
  const root = requireRoot()
  const rootReal = await realpath(root).catch(() => path.resolve(root))
  const mgr = getSharedBrainManager()
  if (!mgr) {
    throw new Error('BrainManager is not initialized.')
  }
  const active = mgr.getActiveBrain()
  if (active && active.isOpen() && mgr.getActiveWorkspaceRoot() === rootReal) {
    return active
  }
  await mgr.openWorkspace(rootReal)
  return mgr.requireActiveBrain()
}

async function buildSnapshot(root: string, eventLimit = 30): Promise<MemorySnapshotDto> {
  const [state, events] = await Promise.all([
    store.loadState(root),
    store.listEvents(root, eventLimit)
  ])
  return { state, events }
}

export function registerMemoryIpcHandlers(): void {
  ipcMain.handle(
    IPC_CHANNELS.MEMORY_GET_SNAPSHOT,
    async (_event, eventLimit = 30): Promise<MemorySnapshotDto> => {
      return buildSnapshot(requireRoot(), eventLimit)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.MEMORY_UPDATE_META,
    async (_event, patch: TaskMetaPatchDto): Promise<MemorySnapshotDto> => {
      const root = requireRoot()
      await store.updateMeta(root, patch)
      return buildSnapshot(root)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.MEMORY_ADD_CHECKLIST,
    async (_event, text: string): Promise<MemorySnapshotDto> => {
      const root = requireRoot()
      await store.addChecklistItem(root, text)
      return buildSnapshot(root)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.MEMORY_TOGGLE_CHECKLIST,
    async (_event, id: string): Promise<MemorySnapshotDto> => {
      const root = requireRoot()
      await store.toggleChecklistItem(root, id)
      return buildSnapshot(root)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.MEMORY_REMOVE_CHECKLIST,
    async (_event, id: string): Promise<MemorySnapshotDto> => {
      const root = requireRoot()
      await store.removeChecklistItem(root, id)
      return buildSnapshot(root)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.MEMORY_ADD_DECISION,
    async (_event, text: string, source?: string): Promise<MemorySnapshotDto> => {
      const root = requireRoot()
      await store.addDecision(root, text, source)
      return buildSnapshot(root)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.MEMORY_REMOVE_DECISION,
    async (_event, id: string): Promise<MemorySnapshotDto> => {
      const root = requireRoot()
      await store.removeDecision(root, id)
      return buildSnapshot(root)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.MEMORY_LOG_EVENT,
    async (
      _event,
      input: { kind: MemoryEventKindDto; summary: string; files?: string[]; source?: string }
    ): Promise<void> => {
      const root = requireRoot()
      await store.appendEvent(root, input)
    }
  )

  ipcMain.handle(IPC_CHANNELS.MEMORY_RESET, async (): Promise<MemorySnapshotDto> => {
    const root = requireRoot()
    await store.resetTask(root)
    return buildSnapshot(root)
  })

  ipcMain.handle(
    IPC_CHANNELS.HANDOFF_BUILD_BRIEF,
    async (_event, options: HandoffBriefRequestDto = {}): Promise<HandoffBriefDto> => {
      const root = requireRoot()
      const [state, events, staged] = await Promise.all([
        store.loadState(root),
        store.listEvents(root, 20),
        getSharedStagingQueue().list(root)
      ])
      return buildHandoffBrief(state, events, {
        workspaceName: path.basename(root),
        fromSource: options.fromSource,
        toTarget: options.toTarget,
        pendingPaths: staged.map((s) => s.relPath),
        maxTokens: options.maxTokens,
        includeResumeInstruction: options.includeResumeInstruction
      })
    }
  )

  // --- ElixirBrain IPC Surface (`brain:*`) ---

  ipcMain.handle(IPC_CHANNELS.BRAIN_GET_SUMMARY, async (): Promise<BrainSummaryDto> => {
    const brain = await requireOpenBrain()
    const summary = await brain.getSummary()
    const migration = getSharedBrainManager()?.getLastMigration() ?? null
    return { ...summary, migration }
  })

  ipcMain.handle(
    IPC_CHANNELS.BRAIN_LIST_EVENTS,
    async (_event, options: BrainListEventsOptionsDto = {}): Promise<BrainEventStreamDto> => {
      const brain = await requireOpenBrain()
      const summary = await brain.getSummary()
      let events: BrainEventDto[]
      if (options.fromSeq !== undefined || options.toSeq !== undefined) {
        events = brain.getEventRange(options.fromSeq, options.toSeq)
        if (options.limit !== undefined && options.limit >= 0) {
          events = options.limit === 0 ? [] : events.slice(-options.limit)
        }
      } else {
        events = brain.getRecentEvents(options.limit ?? 50)
      }
      return { events, latestSeq: summary.latestSeq }
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.BRAIN_RECORD_EVENT,
    async (_event, input: BrainRecordEventInputDto): Promise<BrainEventDto> => {
      const brain = await requireOpenBrain()
      return brain.recordEvent(input)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.BRAIN_LIST_FACTS,
    async (_event, options?: BrainListFactsOptionsDto): Promise<BrainFactDto[]> => {
      const brain = await requireOpenBrain()
      return brain.getActiveFacts(options)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.BRAIN_RECORD_FACT,
    async (_event, input: BrainRecordFactInputDto): Promise<BrainFactDto> => {
      const brain = await requireOpenBrain()
      return brain.recordFact(input)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.BRAIN_SUPERSEDE_FACT,
    async (
      _event,
      targetId: string,
      replacement: BrainRecordFactInputDto
    ): Promise<{ oldFact: BrainFactDto; newFact: BrainFactDto }> => {
      const brain = await requireOpenBrain()
      return brain.supersedeFact(targetId, replacement)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.BRAIN_INVALIDATE_FACT,
    async (_event, targetId: string, reason: string): Promise<BrainFactDto> => {
      const brain = await requireOpenBrain()
      return brain.invalidateFact(targetId, reason)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.BRAIN_GET_FACT_HISTORY,
    async (_event, factId: string): Promise<BrainFactDto[]> => {
      const brain = await requireOpenBrain()
      return brain.getFactHistory(factId)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.BRAIN_FIND_FACT_CONFLICTS,
    async (
      _event,
      candidateText: string,
      candidateTags?: string[]
    ): Promise<BrainFactConflictDto[]> => {
      const brain = await requireOpenBrain()
      return brain.findPotentialConflicts(candidateText, candidateTags)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.BRAIN_CHECK_FRESHNESS,
    async (_event, relPath?: string): Promise<BrainFreshnessDto[]> => {
      const brain = await requireOpenBrain()
      if (typeof relPath === 'string' && relPath.trim()) {
        return [await brain.checkFileFreshness(relPath)]
      }
      return brain.checkAllFreshness()
    }
  )

  ipcMain.handle(IPC_CHANNELS.BRAIN_GET_STALE_ALERTS, async (): Promise<BrainFreshnessDto[]> => {
    const brain = await requireOpenBrain()
    return brain.getStaleAlerts()
  })

  ipcMain.handle(
    IPC_CHANNELS.BRAIN_MARK_FILE_READ,
    async (
      _event,
      relPath: string,
      includeSymbolHash = true
    ): Promise<BrainFreshnessEntryDto> => {
      const brain = await requireOpenBrain()
      return brain.markFileRead(relPath, { includeSymbolHash })
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.BRAIN_MARK_FILE_EDITED,
    async (
      _event,
      relPath: string,
      editor: BrainFileEditorKindDto = 'user',
      includeSymbolHash = true
    ): Promise<BrainFreshnessEntryDto> => {
      const brain = await requireOpenBrain()
      return brain.markFileEdited(relPath, editor, { includeSymbolHash })
    }
  )

  ipcMain.handle(IPC_CHANNELS.BRAIN_FORGET_FILE, async (_event, relPath: string): Promise<boolean> => {
    const brain = await requireOpenBrain()
    return brain.forgetFile(relPath)
  })

  ipcMain.handle(
    IPC_CHANNELS.BRAIN_BUILD_REPOMAP,
    async (_event, options?: BrainRepoMapOptionsDto): Promise<BrainRepoMapDto> => {
      const brain = await requireOpenBrain()
      return brain.buildRepoMap(options)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.BRAIN_COMPILE_CONTEXT,
    async (_event, options: BrainCompileContextInputDto): Promise<BrainCompiledContextDto> => {
      const brain = await requireOpenBrain()
      return brain.compileContext(options)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.BRAIN_LIST_TASKS,
    async (_event, status?: BrainTaskStatusDto): Promise<BrainTaskDto[]> => {
      const brain = await requireOpenBrain()
      return brain.listTasks(status)
    }
  )

  ipcMain.handle(IPC_CHANNELS.BRAIN_GET_READY_TASKS, async (): Promise<BrainTaskDto[]> => {
    const brain = await requireOpenBrain()
    return brain.getReadyTasks()
  })

  ipcMain.handle(
    IPC_CHANNELS.BRAIN_CREATE_TASK,
    async (_event, input: BrainCreateTaskInputDto): Promise<BrainTaskDto> => {
      const brain = await requireOpenBrain()
      return brain.createTask(input)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.BRAIN_UPDATE_TASK_DEPS,
    async (_event, taskId: string, deps: string[]): Promise<BrainTaskDto> => {
      const brain = await requireOpenBrain()
      return brain.updateTaskDeps(taskId, deps)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.BRAIN_CLAIM_TASK,
    async (
      _event,
      taskId: string,
      options?: { worker?: string; worktreePath?: string }
    ): Promise<BrainTaskDto> => {
      const brain = await requireOpenBrain()
      return brain.claimTask(taskId, options)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.BRAIN_SUBMIT_TASK_REVIEW,
    async (_event, taskId: string, handoverSummary: string): Promise<BrainTaskDto> => {
      const brain = await requireOpenBrain()
      return brain.submitTaskForReview(taskId, handoverSummary)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.BRAIN_MARK_TASK_GATE_FAILED,
    async (_event, taskId: string, handoverSummary: string): Promise<BrainTaskDto> => {
      const brain = await requireOpenBrain()
      return brain.markTaskGateFailed(taskId, handoverSummary)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.BRAIN_COMPLETE_TASK,
    async (_event, taskId: string, handoverSummary?: string): Promise<BrainTaskDto> => {
      const brain = await requireOpenBrain()
      return brain.completeTask(taskId, handoverSummary)
    }
  )
}
