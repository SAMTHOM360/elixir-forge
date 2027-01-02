import { ipcMain } from 'electron'
import { CheckpointStore } from '@core/checkpoints'
import {
  syncCheckpointRestoreFreshness,
  syncStagingAcceptFreshness,
  type StagingAcceptFreshnessItem
} from '@core/memory-store'
import { StagingQueue, type PendingEdit } from '@core/staging-queue'
import {
  IPC_CHANNELS,
  type AcceptEditsResultDto,
  type CheckpointSummaryDto,
  type PendingEditDto,
  type RestoreCheckpointResultDto,
  type StageEditInput
} from '@shared/ipc'
import { getActiveBrain } from '../brain-manager'
import { getSharedMemoryStore } from './memory'
import { getActiveWorkspaceRoot } from './workspace'

const queue = new StagingQueue()
const checkpoints = new CheckpointStore()

export function clearStagingForWorkspaceSwitch(): void {
  queue.clear()
}

export function getSharedStagingQueue(): StagingQueue {
  return queue
}

export function getSharedCheckpointStore(): CheckpointStore {
  return checkpoints
}

function requireRoot(): string {
  const root = getActiveWorkspaceRoot()
  if (!root) {
    throw new Error('No workspace folder is currently open.')
  }
  return root
}

function toDto(edit: PendingEdit): PendingEditDto {
  return {
    id: edit.id,
    relPath: edit.relPath,
    kind: edit.kind,
    source: edit.source,
    summary: edit.summary,
    baseExists: edit.baseExists,
    baseContent: edit.baseContent,
    proposedContent: edit.proposedContent,
    originalEol: edit.originalEol,
    createdAt: edit.createdAt,
    conflict: edit.conflict,
    conflictReason: edit.conflictReason
  }
}

export function registerStagingIpcHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.STAGING_LIST, async (): Promise<PendingEditDto[]> => {
    const root = requireRoot()
    const list = await queue.list(root)
    return list.map(toDto)
  })

  ipcMain.handle(
    IPC_CHANNELS.STAGING_STAGE,
    async (_event, input: StageEditInput): Promise<PendingEditDto> => {
      const root = requireRoot()
      const staged = await queue.stage(root, input)
      return toDto(staged)
    }
  )

  ipcMain.handle(IPC_CHANNELS.STAGING_REJECT, (_event, id: string): boolean => {
    const ok = queue.reject(id)
    const root = getActiveWorkspaceRoot()
    if (ok && root) {
      void getSharedMemoryStore()
        .appendEvent(root, { kind: 'reject', summary: `Rejected staged edit ${id}` })
        .catch(() => {})
    }
    return ok
  })

  ipcMain.handle(IPC_CHANNELS.STAGING_REJECT_ALL, (): number => {
    const count = queue.rejectAll()
    const root = getActiveWorkspaceRoot()
    if (count > 0 && root) {
      void getSharedMemoryStore()
        .appendEvent(root, { kind: 'reject', summary: `Rejected ${count} staged edit(s)` })
        .catch(() => {})
    }
    return count
  })

  ipcMain.handle(
    IPC_CHANNELS.STAGING_ACCEPT,
    async (_event, ids: string[]): Promise<AcceptEditsResultDto> => {
      const root = requireRoot()
      const idSet = new Set(ids)
      const pending = await queue.list(root)
      const metaByPath = new Map<string, StagingAcceptFreshnessItem>()
      for (const edit of pending) {
        if (idSet.has(edit.id)) {
          metaByPath.set(edit.relPath, { kind: edit.kind, source: edit.source })
        }
      }

      const res = await queue.accept(root, ids, checkpoints)
      const brain = getActiveBrain()
      const brainReady = Boolean(brain?.isOpen() && brain.workspaceRoot === root)
      if (brain && brainReady) {
        await syncStagingAcceptFreshness(brain, res.applied, metaByPath)
      }

      const mem = getSharedMemoryStore()
      await mem
        .recordFiles(root, 'touched', res.applied, undefined, {
          skipBrainFreshness: brainReady,
          includeSymbolHash: true
        })
        .catch(() => {})
      await mem
        .appendEvent(root, {
          kind: 'accept',
          summary: `Applied ${res.applied.length} edit(s): ${res.applied.join(', ')}`,
          files: res.applied
        })
        .catch(() => {})
      return res
    }
  )

  ipcMain.handle(IPC_CHANNELS.CHECKPOINT_LIST, async (): Promise<CheckpointSummaryDto[]> => {
    const root = requireRoot()
    return checkpoints.list(root)
  })

  ipcMain.handle(
    IPC_CHANNELS.CHECKPOINT_RESTORE,
    async (_event, checkpointId: string): Promise<RestoreCheckpointResultDto> => {
      const root = requireRoot()
      const res = await checkpoints.restore(root, checkpointId)
      const brain = getActiveBrain()
      if (brain?.isOpen() && brain.workspaceRoot === root) {
        await syncCheckpointRestoreFreshness(brain, res.restored, res.removed)
      }
      const files = [...res.restored, ...res.removed]
      await getSharedMemoryStore()
        .appendEvent(root, {
          kind: 'rollback',
          summary: `Rolled back ${checkpointId} (${res.restored.length} restored, ${res.removed.length} removed)`,
          files
        })
        .catch(() => {})
      return res
    }
  )
}
