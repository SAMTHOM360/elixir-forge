import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS, type AppInfo, type ElixirApi } from '@shared/ipc'

const api: ElixirApi = {
  getAppInfo: (): Promise<AppInfo> => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_INFO)
}

contextBridge.exposeInMainWorld('elixir', api)
