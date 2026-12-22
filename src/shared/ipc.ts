export const IPC_CHANNELS = {
  APP_GET_INFO: 'app:get-info',
  WORKSPACE_PICK_FOLDER: 'workspace:pick-folder',
  WORKSPACE_LIST_TREE: 'workspace:list-tree',
  WORKSPACE_READ_FILE: 'workspace:read-file',
  WORKSPACE_BUILD_CONTEXT: 'workspace:build-context',
  STAGING_LIST: 'staging:list',
  STAGING_STAGE: 'staging:stage',
  STAGING_REJECT: 'staging:reject',
  STAGING_REJECT_ALL: 'staging:reject-all',
  STAGING_ACCEPT: 'staging:accept',
  CHECKPOINT_LIST: 'checkpoint:list',
  CHECKPOINT_RESTORE: 'checkpoint:restore'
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

export type PendingEditKind = 'create' | 'modify' | 'delete'

export interface StageEditInput {
  relPath: string
  kind: PendingEditKind
  proposedContent?: string
  source: string
  summary?: string
}

export interface PendingEditDto {
  id: string
  relPath: string
  kind: PendingEditKind
  source: string
  summary?: string
  baseExists: boolean
  baseContent: string
  proposedContent: string
  originalEol: 'lf' | 'crlf'
  createdAt: string
  conflict: boolean
  conflictReason?: string
}

export interface CheckpointSummaryDto {
  id: string
  label: string
  createdAt: string
  fileCount: number
  files: string[]
}

export interface AcceptEditsResultDto {
  checkpoint: CheckpointSummaryDto
  applied: string[]
}

export interface RestoreCheckpointResultDto {
  restored: string[]
  removed: string[]
}

export interface ElixirApi {
  getAppInfo: () => Promise<AppInfo>
  pickFolder: () => Promise<WorkspaceInfo | null>
  listTree: () => Promise<WorkspaceTreeResult>
  readFile: (relPath: string) => Promise<WorkspaceFileResult>
  buildContext: (relPaths: string[]) => Promise<ContextBundleResult>
  listStaged: () => Promise<PendingEditDto[]>
  stageEdit: (input: StageEditInput) => Promise<PendingEditDto>
  rejectStaged: (id: string) => Promise<boolean>
  rejectAllStaged: () => Promise<number>
  acceptStaged: (ids: string[]) => Promise<AcceptEditsResultDto>
  listCheckpoints: () => Promise<CheckpointSummaryDto[]>
  restoreCheckpoint: (checkpointId: string) => Promise<RestoreCheckpointResultDto>
}
