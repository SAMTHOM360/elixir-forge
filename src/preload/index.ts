import { contextBridge, ipcRenderer } from 'electron'
import {
  IPC_CHANNELS,
  type AppInfo,
  type ContextBundleResult,
  type ElixirApi,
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
    ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_BUILD_CONTEXT, relPaths)
}

contextBridge.exposeInMainWorld('elixir', api)
