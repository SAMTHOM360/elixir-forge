import { contextBridge, ipcRenderer } from 'electron'
import {
  IPC_CHANNELS,
  type AcceptEditsResultDto,
  type AdaptersListResultDto,
  type AppInfo,
  type BridgeCaptureOptionsDto,
  type BridgeCaptureResultDto,
  type BridgeSendInputDto,
  type BridgeSendResultDto,
  type BridgeTarget,
  type CdpTargetDto,
  type CheckpointSummaryDto,
  type ContextBundleResult,
  type ContextFileSpec,
  type CreateCustomAdapterInputDto,
  type CreateTabInputDto,
  type ElixirApi,
  type PendingEditDto,
  type RestoreCheckpointResultDto,
  type SiteAdapterDto,
  type StageEditInput,
  type TabsSnapshotDto,
  type TabViewportBoundsDto,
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
  buildContext: (items: Array<string | ContextFileSpec>): Promise<ContextBundleResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_BUILD_CONTEXT, items),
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
    ipcRenderer.invoke(IPC_CHANNELS.CHECKPOINT_RESTORE, checkpointId),
  listAdapters: (): Promise<AdaptersListResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.ADAPTERS_LIST),
  saveCustomAdapter: (input: CreateCustomAdapterInputDto): Promise<SiteAdapterDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.ADAPTERS_SAVE_CUSTOM, input),
  listTabs: (): Promise<TabsSnapshotDto> => ipcRenderer.invoke(IPC_CHANNELS.TABS_LIST),
  createTab: (input: CreateTabInputDto): Promise<TabsSnapshotDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.TABS_CREATE, input),
  activateTab: (tabId: string): Promise<TabsSnapshotDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.TABS_ACTIVATE, tabId),
  hibernateTab: (tabId: string): Promise<TabsSnapshotDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.TABS_HIBERNATE, tabId),
  closeTab: (tabId: string): Promise<TabsSnapshotDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.TABS_CLOSE, tabId),
  reloadTab: (tabId: string): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.TABS_RELOAD, tabId),
  navBackTab: (tabId: string): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.TABS_NAV_BACK, tabId),
  navForwardTab: (tabId: string): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.TABS_NAV_FORWARD, tabId),
  setTabViewport: (bounds: TabViewportBoundsDto): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.TABS_SET_VIEWPORT, bounds),
  openTabExternal: (tabId: string): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.TABS_OPEN_EXTERNAL, tabId),
  onTabsStateChanged: (listener: (snapshot: TabsSnapshotDto) => void): (() => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, snapshot: TabsSnapshotDto) => {
      listener(snapshot)
    }
    ipcRenderer.on(IPC_CHANNELS.TABS_STATE_CHANGED, wrapped)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.TABS_STATE_CHANGED, wrapped)
    }
  },
  launchCdpChrome: (
    initialUrl?: string,
    port?: number
  ): Promise<{ executable: string; port: number }> =>
    ipcRenderer.invoke(IPC_CHANNELS.CDP_LAUNCH_CHROME, initialUrl, port),
  listCdpTargets: (port?: number): Promise<CdpTargetDto[]> =>
    ipcRenderer.invoke(IPC_CHANNELS.CDP_LIST_TARGETS, port),
  sendPromptToTarget: (input: BridgeSendInputDto): Promise<BridgeSendResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRIDGE_SEND_PROMPT, input),
  captureFromTarget: (
    target: BridgeTarget,
    options?: BridgeCaptureOptionsDto
  ): Promise<BridgeCaptureResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRIDGE_CAPTURE_STAGE, target, options),
  parseTextAndStage: (rawText: string, source?: string): Promise<BridgeCaptureResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRIDGE_PARSE_TEXT_STAGE, rawText, source)
}

contextBridge.exposeInMainWorld('elixir', api)
