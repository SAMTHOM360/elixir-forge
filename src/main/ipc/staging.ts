import { ipcMain } from 'electron'
import { CheckpointStore } from '@core/checkpoints'
import { StagingQueue, type PendingEdit } from '@core/staging-queue'
import {
  IPC_CHANNELS,
  type AcceptEditsResultDto,
  type CheckpointSummaryDto,
  type PendingEditDto,
  type RestoreCheckpointResultDto,
  type StageEditInput
} from '@shared/ipc'
import { getActiveWorkspaceRoot } from './workspace'

const queue = new StagingQueue()
const checkpoints = new CheckpointStore()

export function clearStagingForWorkspaceSwitch(): void {
  queue.clear()
}

export function getSharedStagingQueue(): StagingQueue {
  return queue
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
    return queue.reject(id)
  })

  ipcMain.handle(IPC_CHANNELS.STAGING_REJECT_ALL, (): number => {
    return queue.rejectAll()
  })

  ipcMain.handle(
    IPC_CHANNELS.STAGING_ACCEPT,
    async (_event, ids: string[]): Promise<AcceptEditsResultDto> => {
      const root = requireRoot()
      return queue.accept(root, ids, checkpoints)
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
      return checkpoints.restore(root, checkpointId)
    }
  )
}
