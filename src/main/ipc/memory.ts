import { ipcMain } from 'electron'
import path from 'node:path'
import { buildHandoffBrief } from '@core/handoff-brief'
import { JsonFileMemoryStore } from '@core/memory-store'
import {
  IPC_CHANNELS,
  type HandoffBriefDto,
  type HandoffBriefRequestDto,
  type MemoryEventKindDto,
  type MemorySnapshotDto,
  type TaskMetaPatchDto
} from '@shared/ipc'
import { getSharedStagingQueue } from './staging'
import { getActiveWorkspaceRoot } from './workspace'

const store = new JsonFileMemoryStore()

export function getSharedMemoryStore(): JsonFileMemoryStore {
  return store
}

function requireRoot(): string {
  const root = getActiveWorkspaceRoot()
  if (!root) {
    throw new Error('No workspace folder is currently open.')
  }
  return root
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
}
