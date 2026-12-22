export const IPC_CHANNELS = {
  APP_GET_INFO: 'app:get-info',
  WORKSPACE_PICK_FOLDER: 'workspace:pick-folder',
  WORKSPACE_LIST_TREE: 'workspace:list-tree',
  WORKSPACE_READ_FILE: 'workspace:read-file',
  WORKSPACE_BUILD_CONTEXT: 'workspace:build-context'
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

export interface FileNode {
  name: string
  relPath: string
  kind: 'file' | 'dir'
  size?: number
  tokenEstimate?: number
  sensitive?: boolean
  children?: FileNode[]
}

export interface WorkspaceInfo {
  name: string
  rootPath: string
}

export interface WorkspaceTreeResult {
  rootPath: string
  rootName: string
  entries: FileNode[]
  totalFiles: number
  truncated: boolean
}

export interface WorkspaceFileResult {
  relPath: string
  content: string
  eol: 'lf' | 'crlf'
  byteSize: number
  tokenEstimate: number
  sensitive: boolean
}

export interface ContextBundleResult {
  markdown: string
  includedFiles: string[]
  skippedFiles: Array<{ relPath: string; reason: string }>
  totalTokens: number
}

export interface ElixirApi {
  getAppInfo: () => Promise<AppInfo>
  pickFolder: () => Promise<WorkspaceInfo | null>
  listTree: () => Promise<WorkspaceTreeResult>
  readFile: (relPath: string) => Promise<WorkspaceFileResult>
  buildContext: (relPaths: string[]) => Promise<ContextBundleResult>
}
