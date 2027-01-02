import { contextBridge, ipcRenderer } from 'electron'
import {
  IPC_CHANNELS,
  type AcceptEditsResultDto,
  type AccountProfileDto,
  type ApplyEngineControlsResultDto,
  type EngineControlValuesDto,
  type AdaptersListResultDto,
  type ApiAgentRunInputDto,
  type ApiAgentRunResultDto,
  type ApiAgentStreamEventDto,
  type ApiCompleteInputDto,
  type ApiCompletionResultDto,
  type AppInfo,
  type BrainCompileContextInputDto,
  type BrainCompiledContextDto,
  type BrainCreateTaskInputDto,
  type BrainEventDto,
  type BrainEventEnvelopeDto,
  type BrainEventStreamDto,
  type BrainFactConflictDto,
  type BrainFactDto,
  type BrainFileEditorKindDto,
  type BrainFreshnessDto,
  type BrainFreshnessEntryDto,
  type BrainListEventsOptionsDto,
  type BrainListFactsOptionsDto,
  type BrainRecordEventInputDto,
  type BrainRecordFactInputDto,
  type BrainRepoMapDto,
  type BrainRepoMapOptionsDto,
  type BrainSummaryDto,
  type BrainTaskDto,
  type BrainTaskStatusDto,
  type BridgeCaptureOptionsDto,
  type BridgeCaptureResultDto,
  type BridgeSendInputDto,
  type BridgeSendResultDto,
  type BridgeTarget,
  type CdpTargetDto,
  type CheckpointSummaryDto,
  type CommandAssessmentDto,
  type ContextBundleResult,
  type ContextFileSpec,
  type CreateCustomAdapterInputDto,
  type CreateTabInputDto,
  type EditExecutionModeDto,
  type ElixirApi,
  type GhostTargetStatusDto,
  type GoogleLoginInterceptDto,
  type HandoffBriefDto,
  type HandoffBriefRequestDto,
  type McpListResultDto,
  type McpTestResultDto,
  type MemoryEventKindDto,
  type MemorySnapshotDto,
  type PendingEditDto,
  type ProviderListResultDto,
  type SaveMcpServerInputDto,
  type SaveProviderInputDto,
  type SkillDescriptorDto,
  type TaskMetaPatchDto,
  type RestoreCheckpointResultDto,
  type SiteAdapterDto,
  type StageEditInput,
  type TabsSnapshotDto,
  type UpdateTabInputDto,
  type TabViewportBoundsDto,
  type TerminalRunInputDto,
  type TerminalRunResultDto,
  type TerminalShellInfoDto,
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
  listProfiles: (): Promise<AccountProfileDto[]> =>
    ipcRenderer.invoke(IPC_CHANNELS.PROFILES_LIST),
  createProfile: (label: string): Promise<TabsSnapshotDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.PROFILES_CREATE, label),
  deleteProfile: (profileId: string): Promise<TabsSnapshotDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.PROFILES_DELETE, profileId),
  setTabProfile: (tabId: string, profileId: string): Promise<TabsSnapshotDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.TABS_SET_PROFILE, tabId, profileId),
  dismissSessionWarning: (tabId: string): Promise<TabsSnapshotDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.TABS_DISMISS_SESSION_WARNING, tabId),
  continueGoogleLoginInTab: (tabId: string, authUrl: string, isPopup: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.TABS_CONTINUE_GOOGLE_LOGIN, tabId, authUrl, isPopup),
  onGoogleLoginIntercepted: (
    listener: (payload: GoogleLoginInterceptDto) => void
  ): (() => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: GoogleLoginInterceptDto) => {
      listener(payload)
    }
    ipcRenderer.on(IPC_CHANNELS.TABS_GOOGLE_LOGIN_INTERCEPTED, wrapped)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.TABS_GOOGLE_LOGIN_INTERCEPTED, wrapped)
    }
  },
  renameProfile: (profileId: string, label: string): Promise<TabsSnapshotDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.PROFILES_RENAME, profileId, label),
  updateTab: (input: UpdateTabInputDto): Promise<TabsSnapshotDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.TABS_UPDATE, input),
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
  toggleTabDevTools: (tabId?: string): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.TABS_TOGGLE_DEVTOOLS, tabId),
  setTabBackground: (hexColor: string): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.TABS_SET_BACKGROUND, hexColor),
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
  getGhostStatuses: (): Promise<GhostTargetStatusDto[]> =>
    ipcRenderer.invoke(IPC_CHANNELS.GHOST_STATUS),
  syncGhostTab: (tabId: string): Promise<GhostTargetStatusDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.GHOST_SYNC_TAB, tabId),
  loginGhostTab: (tabId: string): Promise<GhostTargetStatusDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.GHOST_LOGIN_TAB, tabId),
  stopGhostTab: (tabId: string): Promise<GhostTargetStatusDto[]> =>
    ipcRenderer.invoke(IPC_CHANNELS.GHOST_STOP_TAB, tabId),
  onGhostStateChanged: (listener: (statuses: GhostTargetStatusDto[]) => void): (() => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, statuses: GhostTargetStatusDto[]) => {
      listener(statuses)
    }
    ipcRenderer.on(IPC_CHANNELS.GHOST_STATE_CHANGED, wrapped)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.GHOST_STATE_CHANGED, wrapped)
    }
  },
  sendPromptToTarget: (input: BridgeSendInputDto): Promise<BridgeSendResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRIDGE_SEND_PROMPT, input),
  captureFromTarget: (
    target: BridgeTarget,
    options?: BridgeCaptureOptionsDto
  ): Promise<BridgeCaptureResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRIDGE_CAPTURE_STAGE, target, options),
  parseTextAndStage: (rawText: string, source?: string): Promise<BridgeCaptureResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRIDGE_PARSE_TEXT_STAGE, rawText, source),
  getMemorySnapshot: (eventLimit?: number): Promise<MemorySnapshotDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.MEMORY_GET_SNAPSHOT, eventLimit),
  updateMemoryMeta: (patch: TaskMetaPatchDto): Promise<MemorySnapshotDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.MEMORY_UPDATE_META, patch),
  addChecklistItem: (text: string): Promise<MemorySnapshotDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.MEMORY_ADD_CHECKLIST, text),
  toggleChecklistItem: (id: string): Promise<MemorySnapshotDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.MEMORY_TOGGLE_CHECKLIST, id),
  removeChecklistItem: (id: string): Promise<MemorySnapshotDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.MEMORY_REMOVE_CHECKLIST, id),
  addDecision: (text: string, source?: string): Promise<MemorySnapshotDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.MEMORY_ADD_DECISION, text, source),
  removeDecision: (id: string): Promise<MemorySnapshotDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.MEMORY_REMOVE_DECISION, id),
  logMemoryEvent: (input: {
    kind: MemoryEventKindDto
    summary: string
    files?: string[]
    source?: string
  }): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.MEMORY_LOG_EVENT, input),
  resetMemory: (): Promise<MemorySnapshotDto> => ipcRenderer.invoke(IPC_CHANNELS.MEMORY_RESET),
  buildHandoffBrief: (options?: HandoffBriefRequestDto): Promise<HandoffBriefDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.HANDOFF_BUILD_BRIEF, options),
  getBrainSummary: (): Promise<BrainSummaryDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_GET_SUMMARY),
  listBrainEvents: (options?: BrainListEventsOptionsDto): Promise<BrainEventStreamDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_LIST_EVENTS, options),
  recordBrainEvent: (input: BrainRecordEventInputDto): Promise<BrainEventDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_RECORD_EVENT, input),
  listBrainFacts: (options?: BrainListFactsOptionsDto): Promise<BrainFactDto[]> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_LIST_FACTS, options),
  recordBrainFact: (input: BrainRecordFactInputDto): Promise<BrainFactDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_RECORD_FACT, input),
  supersedeBrainFact: (
    targetId: string,
    replacement: BrainRecordFactInputDto
  ): Promise<{ oldFact: BrainFactDto; newFact: BrainFactDto }> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_SUPERSEDE_FACT, targetId, replacement),
  invalidateBrainFact: (targetId: string, reason: string): Promise<BrainFactDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_INVALIDATE_FACT, targetId, reason),
  getBrainFactHistory: (factId: string): Promise<BrainFactDto[]> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_GET_FACT_HISTORY, factId),
  findBrainFactConflicts: (
    candidateText: string,
    candidateTags?: string[]
  ): Promise<BrainFactConflictDto[]> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_FIND_FACT_CONFLICTS, candidateText, candidateTags),
  checkBrainFreshness: (relPath?: string): Promise<BrainFreshnessDto[]> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_CHECK_FRESHNESS, relPath),
  getBrainStaleAlerts: (): Promise<BrainFreshnessDto[]> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_GET_STALE_ALERTS),
  markBrainFileRead: (relPath: string, includeSymbolHash = true): Promise<BrainFreshnessEntryDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_MARK_FILE_READ, relPath, includeSymbolHash),
  markBrainFileEdited: (
    relPath: string,
    editor: BrainFileEditorKindDto = 'user',
    includeSymbolHash = true
  ): Promise<BrainFreshnessEntryDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_MARK_FILE_EDITED, relPath, editor, includeSymbolHash),
  forgetBrainFile: (relPath: string): Promise<boolean> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_FORGET_FILE, relPath),
  buildBrainRepoMap: (options?: BrainRepoMapOptionsDto): Promise<BrainRepoMapDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_BUILD_REPOMAP, options),
  compileBrainContext: (options: BrainCompileContextInputDto): Promise<BrainCompiledContextDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_COMPILE_CONTEXT, options),
  listBrainTasks: (status?: BrainTaskStatusDto): Promise<BrainTaskDto[]> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_LIST_TASKS, status),
  getReadyBrainTasks: (): Promise<BrainTaskDto[]> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_GET_READY_TASKS),
  createBrainTask: (input: BrainCreateTaskInputDto): Promise<BrainTaskDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_CREATE_TASK, input),
  updateBrainTaskDeps: (taskId: string, deps: string[]): Promise<BrainTaskDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_UPDATE_TASK_DEPS, taskId, deps),
  claimBrainTask: (
    taskId: string,
    options?: { worker?: string; worktreePath?: string }
  ): Promise<BrainTaskDto> => ipcRenderer.invoke(IPC_CHANNELS.BRAIN_CLAIM_TASK, taskId, options),
  submitBrainTaskForReview: (taskId: string, handoverSummary: string): Promise<BrainTaskDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_SUBMIT_TASK_REVIEW, taskId, handoverSummary),
  markBrainTaskGateFailed: (taskId: string, handoverSummary: string): Promise<BrainTaskDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_MARK_TASK_GATE_FAILED, taskId, handoverSummary),
  completeBrainTask: (taskId: string, handoverSummary?: string): Promise<BrainTaskDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.BRAIN_COMPLETE_TASK, taskId, handoverSummary),
  onBrainEvent: (listener: (envelope: BrainEventEnvelopeDto) => void): (() => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, envelope: BrainEventEnvelopeDto) => {
      listener(envelope)
    }
    ipcRenderer.on(IPC_CHANNELS.BRAIN_EVENT, wrapped)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.BRAIN_EVENT, wrapped)
    }
  },
  listProviders: (): Promise<ProviderListResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.PROVIDERS_LIST),
  saveProvider: (input: SaveProviderInputDto): Promise<ProviderListResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.PROVIDERS_SAVE, input),
  deleteProvider: (id: string): Promise<ProviderListResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.PROVIDERS_DELETE, id),
  testProvider: (id: string): Promise<ApiCompletionResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.PROVIDERS_TEST, id),
  listProviderModels: (input: {
    id?: string
    baseUrl: string
    apiKey?: string
  }): Promise<{ ok: boolean; models: string[]; error?: string }> =>
    ipcRenderer.invoke(IPC_CHANNELS.PROVIDERS_LIST_MODELS, input),
  completeWithApi: (input: ApiCompleteInputDto): Promise<ApiCompletionResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.PROVIDERS_COMPLETE, input),
  compressBriefWithApi: (rawBrief: string, targetTokens?: number): Promise<ApiCompletionResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.PROVIDERS_COMPRESS_BRIEF, rawBrief, targetTokens),
  runApiAgent: (input: ApiAgentRunInputDto): Promise<ApiAgentRunResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.PROVIDERS_RUN_AGENT, input),
  abortApiAgent: (runId: string): Promise<boolean> =>
    ipcRenderer.invoke(IPC_CHANNELS.PROVIDERS_ABORT_AGENT, runId),
  onApiAgentEvent: (listener: (event: ApiAgentStreamEventDto) => void): (() => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, ev: ApiAgentStreamEventDto) => {
      listener(ev)
    }
    ipcRenderer.on(IPC_CHANNELS.PROVIDERS_AGENT_EVENT, wrapped)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.PROVIDERS_AGENT_EVENT, wrapped)
    }
  },
  getTerminalShell: (): Promise<TerminalShellInfoDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.TERMINAL_GET_SHELL),
  evaluateCommand: (command: string): Promise<CommandAssessmentDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.TERMINAL_EVALUATE, command),
  approveCommandOnce: (command: string): Promise<{ token: string; cwd: string }> =>
    ipcRenderer.invoke(IPC_CHANNELS.TERMINAL_APPROVE_ONCE, command),
  runTerminalCommand: (input: TerminalRunInputDto): Promise<TerminalRunResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.TERMINAL_RUN, input),
  abortTerminalCommand: (runId: string): Promise<boolean> =>
    ipcRenderer.invoke(IPC_CHANNELS.TERMINAL_ABORT, runId),
  getToolEditMode: (): Promise<EditExecutionModeDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.TOOLS_GET_EDIT_MODE),
  setToolEditMode: (mode: EditExecutionModeDto): Promise<EditExecutionModeDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.TOOLS_SET_EDIT_MODE, mode),
  approveAndExecuteAiCommand: (input: {
    command: string
    path?: string
    approvalToken: string
    callName?: string
    toolArgs?: Record<string, unknown>
  }): Promise<{ ok: boolean; resultMarkdown: string; error?: string }> =>
    ipcRenderer.invoke(IPC_CHANNELS.TOOLS_APPROVE_EXECUTE, input),
  listMcpServers: (): Promise<McpListResultDto> => ipcRenderer.invoke(IPC_CHANNELS.MCP_LIST),
  saveMcpServer: (input: SaveMcpServerInputDto): Promise<McpListResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.MCP_SAVE, input),
  deleteMcpServer: (id: string): Promise<McpListResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.MCP_DELETE, id),
  toggleMcpServer: (id: string, enabled: boolean): Promise<McpListResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.MCP_TOGGLE, id, enabled),
  testMcpServer: (input: { id?: string; config?: SaveMcpServerInputDto }): Promise<McpTestResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.MCP_TEST, input),
  refreshMcpServers: (): Promise<McpListResultDto> => ipcRenderer.invoke(IPC_CHANNELS.MCP_REFRESH),
  listSkills: (): Promise<SkillDescriptorDto[]> => ipcRenderer.invoke(IPC_CHANNELS.SKILLS_LIST),
  getAllEngineControls: (): Promise<Record<string, EngineControlValuesDto>> =>
    ipcRenderer.invoke(IPC_CHANNELS.ENGINE_CONTROLS_GET_ALL),
  setEngineControls: (
    engineKey: string,
    values: EngineControlValuesDto
  ): Promise<Record<string, EngineControlValuesDto>> =>
    ipcRenderer.invoke(IPC_CHANNELS.ENGINE_CONTROLS_SET, engineKey, values),
  applyEngineControls: (input: {
    engineKey: string
    target: BridgeTarget
    values: EngineControlValuesDto
  }): Promise<ApplyEngineControlsResultDto> =>
    ipcRenderer.invoke(IPC_CHANNELS.ENGINE_CONTROLS_APPLY, input)
}

contextBridge.exposeInMainWorld('elixir', api)
