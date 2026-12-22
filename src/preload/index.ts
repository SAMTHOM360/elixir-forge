import { contextBridge, ipcRenderer } from 'electron'
import {
  IPC_CHANNELS,
  type AcceptEditsResultDto,
  type AppInfo,
  type CheckpointSummaryDto,
  type ContextBundleResult,
  type ElixirApi,
  type PendingEditDto,
  type RestoreCheckpointResultDto,
  type StageEditInput,
  type WorkspaceFileResult,
  type WorkspaceInfo,
  type WorkspaceTreeResult
} from '@shared/ipc'

const api: ElixirApi = {
  getAppInfo: (): Promise<AppInfo> => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_INFO),
  pickFolder: (): Promise<WorkspaceInfo | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_PICK_FOLDER),
  listTree: (): Promise<WorkspaceTreeResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_LIST_TREE),
  readFile: (relPath: string): Promise<WorkspaceFileResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_READ_FILE, relPath),
  buildContext: (relPaths: string[]): Promise<ContextBundleResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_BUILD_CONTEXT, relPaths),
  listStaged: (): Promise<PendingEditDto[]> => ipcRenderer.invoke(IPC_CHANNELS.STAGING_LIST),
  stageEdit: (input: StageEditInput): Promise<PendingEditDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.STAGING_STAGE, input),
  rejectStaged: (id: string): Promise<boolean> =>
    ipcRenderer.invoke(IPC_CHANNELS.STAGING_REJECT, id),
  rejectAllStaged: (): Promise<number> => ipcRenderer.invoke(IPC_CHANNELS.STAGING_REJECT_ALL),
  acceptStaged: (ids: string[]): Promise<AcceptEditsResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.STAGING_ACCEPT, ids),
  listCheckpoints: (): Promise<CheckpointSummaryDto[]> =>
    ipcRenderer.invoke(IPC_CHANNELS.CHECKPOINT_LIST),
  restoreCheckpoint: (checkpointId: string): Promise<RestoreCheckpointResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.CHECKPOINT_RESTORE, checkpointId)
}

contextBridge.exposeInMainWorld('elixir', api)
