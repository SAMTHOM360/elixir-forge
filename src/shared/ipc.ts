export const IPC_CHANNELS = {
  APP_GET_INFO: 'app:get-info'
} as const

export interface AppInfo {
  name: string
  version: string
  platform: NodeJS.Platform
  arch: string
  electron: string
  chrome: string
  node: string
}

export interface ElixirApi {
  getAppInfo: () => Promise<AppInfo>
}
