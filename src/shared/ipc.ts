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
  CHECKPOINT_RESTORE: 'checkpoint:restore',
  ADAPTERS_LIST: 'adapters:list',
  ADAPTERS_SAVE_CUSTOM: 'adapters:save-custom',
  TABS_LIST: 'tabs:list',
  TABS_CREATE: 'tabs:create',
  TABS_ACTIVATE: 'tabs:activate',
  TABS_HIBERNATE: 'tabs:hibernate',
  TABS_CLOSE: 'tabs:close',
  TABS_RELOAD: 'tabs:reload',
  TABS_NAV_BACK: 'tabs:nav-back',
  TABS_NAV_FORWARD: 'tabs:nav-forward',
  TABS_SET_VIEWPORT: 'tabs:set-viewport',
  TABS_OPEN_EXTERNAL: 'tabs:open-external',
  TABS_TOGGLE_DEVTOOLS: 'tabs:toggle-devtools',
  TABS_SET_BACKGROUND: 'tabs:set-background',
  TABS_SET_PROFILE: 'tabs:set-profile',
  TABS_DISMISS_SESSION_WARNING: 'tabs:dismiss-session-warning',
  TABS_GOOGLE_LOGIN_INTERCEPTED: 'tabs:google-login-intercepted',
  TABS_CONTINUE_GOOGLE_LOGIN: 'tabs:continue-google-login',
  TABS_STATE_CHANGED: 'tabs:state-changed',
  PROFILES_LIST: 'profiles:list',
  PROFILES_CREATE: 'profiles:create',
  PROFILES_DELETE: 'profiles:delete',
  PROFILES_RENAME: 'profiles:rename',
  TABS_UPDATE: 'tabs:update',
  ENGINE_CONTROLS_GET_ALL: 'engine-controls:get-all',
  ENGINE_CONTROLS_SET: 'engine-controls:set',
  ENGINE_CONTROLS_APPLY: 'engine-controls:apply',
  CDP_LAUNCH_CHROME: 'cdp:launch-chrome',
  CDP_LIST_TARGETS: 'cdp:list-targets',
  GHOST_STATUS: 'ghost:status',
  GHOST_SYNC_TAB: 'ghost:sync-tab',
  GHOST_LOGIN_TAB: 'ghost:login-tab',
  GHOST_STOP_TAB: 'ghost:stop-tab',
  GHOST_STATE_CHANGED: 'ghost:state-changed',
  BRIDGE_SEND_PROMPT: 'bridge:send-prompt',
  BRIDGE_CAPTURE_STAGE: 'bridge:capture-stage',
  BRIDGE_PARSE_TEXT_STAGE: 'bridge:parse-text-stage',
  MEMORY_GET_SNAPSHOT: 'memory:get-snapshot',
  MEMORY_UPDATE_META: 'memory:update-meta',
  MEMORY_ADD_CHECKLIST: 'memory:add-checklist',
  MEMORY_TOGGLE_CHECKLIST: 'memory:toggle-checklist',
  MEMORY_REMOVE_CHECKLIST: 'memory:remove-checklist',
  MEMORY_ADD_DECISION: 'memory:add-decision',
  MEMORY_REMOVE_DECISION: 'memory:remove-decision',
  MEMORY_LOG_EVENT: 'memory:log-event',
  MEMORY_RESET: 'memory:reset',
  HANDOFF_BUILD_BRIEF: 'handoff:build-brief',
  BRAIN_EVENT: 'brain:event',
  PROVIDERS_LIST: 'providers:list',
  PROVIDERS_SAVE: 'providers:save',
  PROVIDERS_DELETE: 'providers:delete',
  PROVIDERS_TEST: 'providers:test',
  PROVIDERS_LIST_MODELS: 'providers:list-models',
  PROVIDERS_COMPLETE: 'providers:complete',
  PROVIDERS_COMPRESS_BRIEF: 'providers:compress-brief',
  PROVIDERS_RUN_AGENT: 'providers:run-agent',
  PROVIDERS_ABORT_AGENT: 'providers:abort-agent',
  PROVIDERS_AGENT_EVENT: 'providers:agent-event',
  TERMINAL_GET_SHELL: 'terminal:get-shell',
  TERMINAL_EVALUATE: 'terminal:evaluate',
  TERMINAL_APPROVE_ONCE: 'terminal:approve-once',
  TERMINAL_RUN: 'terminal:run',
  TERMINAL_ABORT: 'terminal:abort',
  TOOLS_GET_EDIT_MODE: 'tools:get-edit-mode',
  TOOLS_SET_EDIT_MODE: 'tools:set-edit-mode',
  TOOLS_APPROVE_EXECUTE: 'tools:approve-execute',
  MCP_LIST: 'mcp:list',
  MCP_SAVE: 'mcp:save',
  MCP_DELETE: 'mcp:delete',
  MCP_TOGGLE: 'mcp:toggle',
  MCP_TEST: 'mcp:test',
  MCP_REFRESH: 'mcp:refresh',
  SKILLS_LIST: 'skills:list'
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

export interface ContextFileSpec {
  relPath: string
  lineRange?: string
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

export type AdapterThinkingModeDto = 'none' | 'toggle' | 'levels'

export interface AdapterModelOptionDto {
  id: string
  label: string
  badge?: string
  matchText?: string
}

export interface AdapterControlSelectorsDto {
  modelTrigger?: string
  modelOption?: string
  thinkingToggle?: string
  thinkingMenuTrigger?: string
  searchToggle?: string
  thinkingTrigger?: string
  thinkingOption?: string
  temperatureInput?: string
  systemPromptInput?: string
}

export interface SiteAdapterControlsDto {
  models?: AdapterModelOptionDto[]
  thinkingMode: AdapterThinkingModeDto
  thinkingLabel?: string
  thinkingLevels?: string[]
  supportsSearchToggle?: boolean
  searchLabel?: string
  supportsTemperature?: boolean
  temperatureMin?: number
  temperatureMax?: number
  temperatureStep?: number
  defaultTemperature?: number
  supportsSystemPrompt?: boolean
  selectors?: AdapterControlSelectorsDto
}

export interface EngineControlValuesDto {
  model?: string
  thinkingEnabled?: boolean
  searchEnabled?: boolean
  thinkingLevel?: string
  temperature?: number
  systemPrompt?: string
}

export interface ApplyEngineControlsResultDto {
  ok: boolean
  applied: string[]
  skipped: string[]
  current?: EngineControlValuesDto
  reason?: string
}

export interface SiteAdapterDto {
  schemaVersion: 1
  id: string
  name: string
  url: string
  category: 'built-in' | 'custom'
  enabled: boolean
  authMode: 'webview-or-cdp' | 'cdp-recommended' | 'webview-only'
  selectors: {
    input: string
    sendButton: string
    responseContainer: string
    stopButton: string
  }
  limitKeywords: string[]
  maxInputChars?: number
  controls?: SiteAdapterControlsDto
  notes?: string
}

export interface AdaptersListResultDto {
  adapters: SiteAdapterDto[]
  issues: Array<{ file: string; error: string }>
}

export type TabRuntimeStatus = 'hibernated' | 'loading' | 'ready' | 'error'

export interface AccountProfileDto {
  id: string
  label: string
  partition: string
  createdAt: string
  cdpAuthEstablishedAt?: string
}

export interface GoogleLoginInterceptDto {
  tabId: string
  tabLabel: string
  profileId: string
  profileLabel: string
  targetUrl: string
  authUrl: string
  isPopup: boolean
}

export interface BrowserTabDto {
  id: string
  adapterId: string
  label: string
  partition: string
  profileId?: string
  url: string
  authMode: 'webview-or-cdp' | 'cdp-recommended' | 'webview-only'
  status: TabRuntimeStatus
  currentUrl: string
  canGoBack: boolean
  canGoForward: boolean
  hasCdpSessionJump?: boolean
  lastSessionVerifiedAt?: string
  sessionExpiryWarning?: boolean
  errorMessage?: string
}

export interface TabsSnapshotDto {
  tabs: BrowserTabDto[]
  activeTabId: string | null
  profiles: AccountProfileDto[]
}

export interface CreateTabInputDto {
  adapterId: string
  label?: string
  profileId?: string
}

export interface UpdateTabInputDto {
  tabId: string
  label?: string
  profileId?: string
}

export interface CreateCustomAdapterInputDto {
  id: string
  name: string
  url: string
  inputSelector?: string
  sendSelector?: string
  responseSelector?: string
  stopSelector?: string
}

export interface TabViewportBoundsDto {
  x: number
  y: number
  width: number
  height: number
  visible: boolean
}

export interface CdpTargetDto {
  id: string
  title: string
  url: string
  webSocketDebuggerUrl: string
}

export type GhostProfileStateDto =
  | 'stopped'
  | 'starting'
  | 'syncing'
  | 'logging-in'
  | 'ready'
  | 'needs-login'
  | 'error'

export interface GhostLiveControlsSnapshotDto {
  currentModelId?: string
  currentModelLabel?: string
  currentThinkingLevel?: string
  thinkingLevels?: string[]
  models?: Array<{ id: string; label: string; matchText: string }>
  hasTemperature?: boolean
  updatedAt?: string
}

export interface GhostTargetStatusDto {
  accountId: string
  profileId?: string
  adapterId: string
  label: string
  state: GhostProfileStateDto
  port?: number
  wsUrl?: string
  targetUrl?: string
  lastSyncedAt?: string
  syncedCookieCount?: number
  /** Epoch ms when idle auto-stop fires (undefined while paused or stopped). */
  idleStopAt?: number
  /** True while an operation/stream is active and the idle sleep timer is paused. */
  idleTimerPaused?: boolean
  /** Live model, thinking levels, and starred models scraped from the active Ghost tab. */
  liveControls?: GhostLiveControlsSnapshotDto
  errorMessage?: string
}

export type BridgeTarget =
  | { kind: 'tab'; tabId: string }
  | { kind: 'cdp'; wsUrl: string; adapterId: string; label?: string }

export interface BridgeSendInputDto {
  target: BridgeTarget
  promptText: string
  contextRelPaths?: string[]
  contextItems?: ContextFileSpec[]
  attachmentPaths?: string[]
  includeInstructions: boolean
  includeInit?: boolean
  autoSend: boolean
}

export interface BridgeSendResultDto {
  ok: boolean
  sent: boolean
  reason?: string
  charCount: number
}

export interface BridgeCaptureOptionsDto {
  statusOnly?: boolean
}

export type EditExecutionModeDto = 'stage' | 'auto-apply-checkpoint'

export interface PendingAiCommandDto {
  callName: string
  command: string
  purpose: string
  path?: string
  toolArgs?: Record<string, unknown>
  assessment: CommandAssessmentDto
  cwd: string
}

export interface BridgeCaptureResultDto {
  isGenerating: boolean
  limitWarning: string | null
  responseDigest?: string
  responseText?: string
  stagedPaths: string[]
  appliedPaths?: string[]
  readCount: number
  searchCount: number
  followUpMarkdown: string
  pendingCommands?: PendingAiCommandDto[]
  errors: string[]
}

export type MemoryEventKindDto =
  | 'read'
  | 'search'
  | 'stage'
  | 'accept'
  | 'reject'
  | 'rollback'
  | 'error'
  | 'decision'
  | 'handoff'
  | 'limit_hit'
  | 'note'

export interface ChecklistItemDto {
  id: string
  text: string
  done: boolean
  updatedAt: string
}

export interface DecisionEntryDto {
  id: string
  text: string
  source?: string
  createdAt: string
}

export interface MemoryEventDto {
  id: string
  kind: MemoryEventKindDto
  summary: string
  files?: string[]
  source?: string
  createdAt: string
}

export interface TaskStateDto {
  schemaVersion: 1
  goal: string
  nextStep: string
  activeError: string
  lastSource: string
  checklist: ChecklistItemDto[]
  decisions: DecisionEntryDto[]
  recentFiles: string[]
  touchedFiles: string[]
  updatedAt: string
}

export interface TaskMetaPatchDto {
  goal?: string
  nextStep?: string
  activeError?: string
  lastSource?: string
}

export interface MemorySnapshotDto {
  state: TaskStateDto
  events: MemoryEventDto[]
}

export interface HandoffBriefRequestDto {
  fromSource?: string
  toTarget?: string
  maxTokens?: number
  includeResumeInstruction?: boolean
}

export interface BrainEventEnvelopeDto {
  event: string
  payload: unknown
  workspaceRoot: string
  ts: string
}

export interface HandoffBriefDto {
  markdown: string
  tokenEstimate: number
  truncated: boolean
}

export type ProviderPresetIdDto = 'omniroute' | 'gemini' | 'openrouter' | 'groq' | 'glm' | 'custom'

export interface ProviderPresetDto {
  id: ProviderPresetIdDto
  label: string
  baseUrl: string
  defaultModel: string
  requiresKey: boolean
  notes: string
}

export interface ProviderUsageStatsDto {
  providerId: string
  requests: number
  successes: number
  failures: number
  rateLimits: number
  totalTokens: number
  lastError?: string
  lastUsedAt?: string
}

export interface ProviderPublicDto {
  id: string
  name: string
  preset: ProviderPresetIdDto
  baseUrl: string
  model: string
  enabled: boolean
  priority: number
  timeoutMs?: number
  requiresKey: boolean
  hasApiKey: boolean
  apiKeyPreview: string
  usage?: ProviderUsageStatsDto
}

export interface SaveProviderInputDto {
  id?: string
  name: string
  preset: ProviderPresetIdDto
  baseUrl: string
  model: string
  apiKey?: string
  clearApiKey?: boolean
  enabled: boolean
  priority: number
  timeoutMs?: number
  requiresKey?: boolean
}

export interface ProviderListResultDto {
  providers: ProviderPublicDto[]
  presets: ProviderPresetDto[]
  encryptionAvailable: boolean
}

export interface ApiChatMessageDto {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ApiCompletionAttemptDto {
  providerId: string
  providerName: string
  model: string
  ok: boolean
  status?: number
  retryable?: boolean
  error?: string
  latencyMs: number
}

export interface ApiCompletionResultDto {
  ok: boolean
  providerId?: string
  providerName?: string
  model?: string
  content: string
  attempts: ApiCompletionAttemptDto[]
  usage?: {
    promptTokens?: number
    completionTokens?: number
    totalTokens?: number
  }
  error?: string
}

export interface ApiCompleteInputDto {
  messages: ApiChatMessageDto[]
  temperature?: number
  maxTokens?: number
  preferredProviderId?: string
}

export type ApiAgentStreamEventDto =
  | { runId: string; type: 'status'; step: number; text: string }
  | { runId: string; type: 'delta'; step: number; delta: string }
  | { runId: string; type: 'tool'; step: number; summary: string }
  | { runId: string; type: 'staged'; step: number; paths: string[] }
  | { runId: string; type: 'error'; step: number; message: string }

export interface ApiAgentRunInputDto {
  runId: string
  history: ApiChatMessageDto[]
  userPrompt: string
  contextItems?: ContextFileSpec[]
  attachmentPaths?: string[]
  includeMemory?: boolean
  preferredProviderId?: string
  modelOverride?: string
  temperature?: number
  systemPrompt?: string
  maxSteps?: number
}

export interface ApiAgentRunResultDto {
  ok: boolean
  providerId?: string
  providerName?: string
  model?: string
  finalContent: string
  newMessages: ApiChatMessageDto[]
  stagedPaths: string[]
  appliedPaths?: string[]
  readCount: number
  searchCount: number
  steps: number
  attempts: ApiCompletionAttemptDto[]
  errors: string[]
  error?: string
}

export type CommandRiskLevelDto = 'safe' | 'caution' | 'blocked'

export interface CommandAssessmentDto {
  command: string
  risk: CommandRiskLevelDto
  reasons: string[]
  requiresApproval: boolean
}

export interface TerminalShellInfoDto {
  executable: string
  label: string
  kind: 'posix' | 'powershell' | 'cmd'
  cwd: string | null
}

export interface TerminalRunInputDto {
  runId: string
  command: string
  approvalToken?: string
  fromAi?: boolean
  timeoutMs?: number
}

export interface TerminalRunResultDto {
  ok: boolean
  command: string
  cwd: string
  exitCode: number | null
  stdout: string
  stderr: string
  truncated: boolean
  durationMs: number
  error?: string
}

export type McpTransportTypeDto = 'stdio' | 'http' | 'sse'

export interface McpServerPublicDto {
  id: string
  name: string
  transport: McpTransportTypeDto
  enabled: boolean
  command?: string
  args?: string[]
  envKeys?: string[]
  url?: string
  headerKeys?: string[]
  requireApproval: boolean
  timeoutMs?: number
}

export interface SaveMcpServerInputDto {
  id: string
  name: string
  transport: McpTransportTypeDto
  enabled: boolean
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
  preserveSecrets?: boolean
  requireApproval?: boolean
  timeoutMs?: number
}

export interface McpServerStatusDto {
  id: string
  name: string
  transport: McpTransportTypeDto
  enabled: boolean
  status: 'disconnected' | 'connected' | 'error'
  toolCount: number
  tools: string[]
  error?: string
}

export interface McpListResultDto {
  servers: McpServerPublicDto[]
  statuses: McpServerStatusDto[]
}

export interface McpTestResultDto {
  ok: boolean
  toolCount: number
  tools: string[]
  error?: string
}

export interface SkillDescriptorDto {
  name: string
  description: string
  relativePath: string
  sourceDir: string
  skillFilePath: string
  source: 'workspace' | 'builtin'
}

export interface ElixirApi {
  getAppInfo: () => Promise<AppInfo>
  pickFolder: () => Promise<WorkspaceInfo | null>
  listTree: () => Promise<WorkspaceTreeResult>
  readFile: (relPath: string) => Promise<WorkspaceFileResult>
  buildContext: (items: Array<string | ContextFileSpec>) => Promise<ContextBundleResult>
  listStaged: () => Promise<PendingEditDto[]>
  stageEdit: (input: StageEditInput) => Promise<PendingEditDto>
  rejectStaged: (id: string) => Promise<boolean>
  rejectAllStaged: () => Promise<number>
  acceptStaged: (ids: string[]) => Promise<AcceptEditsResultDto>
  listCheckpoints: () => Promise<CheckpointSummaryDto[]>
  restoreCheckpoint: (checkpointId: string) => Promise<RestoreCheckpointResultDto>
  listAdapters: () => Promise<AdaptersListResultDto>
  saveCustomAdapter: (input: CreateCustomAdapterInputDto) => Promise<SiteAdapterDto>
  listTabs: () => Promise<TabsSnapshotDto>
  createTab: (input: CreateTabInputDto) => Promise<TabsSnapshotDto>
  listProfiles: () => Promise<AccountProfileDto[]>
  createProfile: (label: string) => Promise<TabsSnapshotDto>
  deleteProfile: (profileId: string) => Promise<TabsSnapshotDto>
  setTabProfile: (tabId: string, profileId: string) => Promise<TabsSnapshotDto>
  dismissSessionWarning: (tabId: string) => Promise<TabsSnapshotDto>
  continueGoogleLoginInTab: (tabId: string, authUrl: string, isPopup: boolean) => Promise<void>
  onGoogleLoginIntercepted: (listener: (payload: GoogleLoginInterceptDto) => void) => () => void
  renameProfile: (profileId: string, label: string) => Promise<TabsSnapshotDto>
  updateTab: (input: UpdateTabInputDto) => Promise<TabsSnapshotDto>
  activateTab: (tabId: string) => Promise<TabsSnapshotDto>
  hibernateTab: (tabId: string) => Promise<TabsSnapshotDto>
  closeTab: (tabId: string) => Promise<TabsSnapshotDto>
  reloadTab: (tabId: string) => Promise<void>
  navBackTab: (tabId: string) => Promise<void>
  navForwardTab: (tabId: string) => Promise<void>
  setTabViewport: (bounds: TabViewportBoundsDto) => Promise<void>
  openTabExternal: (tabId: string) => Promise<void>
  toggleTabDevTools: (tabId?: string) => Promise<void>
  setTabBackground: (hexColor: string) => Promise<void>
  onTabsStateChanged: (listener: (snapshot: TabsSnapshotDto) => void) => () => void
  launchCdpChrome: (initialUrl?: string, port?: number) => Promise<{ executable: string; port: number }>
  listCdpTargets: (port?: number) => Promise<CdpTargetDto[]>
  getGhostStatuses: () => Promise<GhostTargetStatusDto[]>
  syncGhostTab: (tabId: string) => Promise<GhostTargetStatusDto>
  loginGhostTab: (tabId: string) => Promise<GhostTargetStatusDto>
  stopGhostTab: (tabId: string) => Promise<GhostTargetStatusDto[]>
  onGhostStateChanged: (listener: (statuses: GhostTargetStatusDto[]) => void) => () => void
  sendPromptToTarget: (input: BridgeSendInputDto) => Promise<BridgeSendResultDto>
  captureFromTarget: (
    target: BridgeTarget,
    options?: BridgeCaptureOptionsDto
  ) => Promise<BridgeCaptureResultDto>
  parseTextAndStage: (rawText: string, source?: string) => Promise<BridgeCaptureResultDto>
  getMemorySnapshot: (eventLimit?: number) => Promise<MemorySnapshotDto>
  updateMemoryMeta: (patch: TaskMetaPatchDto) => Promise<MemorySnapshotDto>
  addChecklistItem: (text: string) => Promise<MemorySnapshotDto>
  toggleChecklistItem: (id: string) => Promise<MemorySnapshotDto>
  removeChecklistItem: (id: string) => Promise<MemorySnapshotDto>
  addDecision: (text: string, source?: string) => Promise<MemorySnapshotDto>
  removeDecision: (id: string) => Promise<MemorySnapshotDto>
  logMemoryEvent: (input: { kind: MemoryEventKindDto; summary: string; files?: string[]; source?: string }) => Promise<void>
  resetMemory: () => Promise<MemorySnapshotDto>
  buildHandoffBrief: (options?: HandoffBriefRequestDto) => Promise<HandoffBriefDto>
  listProviders: () => Promise<ProviderListResultDto>
  saveProvider: (input: SaveProviderInputDto) => Promise<ProviderListResultDto>
  deleteProvider: (id: string) => Promise<ProviderListResultDto>
  testProvider: (id: string) => Promise<ApiCompletionResultDto>
  listProviderModels: (input: {
    id?: string
    baseUrl: string
    apiKey?: string
  }) => Promise<{ ok: boolean; models: string[]; error?: string }>
  completeWithApi: (input: ApiCompleteInputDto) => Promise<ApiCompletionResultDto>
  compressBriefWithApi: (rawBrief: string, targetTokens?: number) => Promise<ApiCompletionResultDto>
  runApiAgent: (input: ApiAgentRunInputDto) => Promise<ApiAgentRunResultDto>
  abortApiAgent: (runId: string) => Promise<boolean>
  onApiAgentEvent: (listener: (event: ApiAgentStreamEventDto) => void) => () => void
  getTerminalShell: () => Promise<TerminalShellInfoDto>
  evaluateCommand: (command: string) => Promise<CommandAssessmentDto>
  approveCommandOnce: (command: string) => Promise<{ token: string; cwd: string }>
  runTerminalCommand: (input: TerminalRunInputDto) => Promise<TerminalRunResultDto>
  abortTerminalCommand: (runId: string) => Promise<boolean>
  getToolEditMode: () => Promise<EditExecutionModeDto>
  setToolEditMode: (mode: EditExecutionModeDto) => Promise<EditExecutionModeDto>
  approveAndExecuteAiCommand: (input: {
    command: string
    path?: string
    approvalToken: string
    callName?: string
    toolArgs?: Record<string, unknown>
  }) => Promise<{ ok: boolean; resultMarkdown: string; error?: string }>
  listMcpServers: () => Promise<McpListResultDto>
  saveMcpServer: (input: SaveMcpServerInputDto) => Promise<McpListResultDto>
  deleteMcpServer: (id: string) => Promise<McpListResultDto>
  toggleMcpServer: (id: string, enabled: boolean) => Promise<McpListResultDto>
  testMcpServer: (input: { id?: string; config?: SaveMcpServerInputDto }) => Promise<McpTestResultDto>
  refreshMcpServers: () => Promise<McpListResultDto>
  listSkills: () => Promise<SkillDescriptorDto[]>
  getAllEngineControls: () => Promise<Record<string, EngineControlValuesDto>>
  setEngineControls: (
    engineKey: string,
    values: EngineControlValuesDto
  ) => Promise<Record<string, EngineControlValuesDto>>
  applyEngineControls: (input: {
    engineKey: string
    target: BridgeTarget
    values: EngineControlValuesDto
  }) => Promise<ApplyEngineControlsResultDto>
}
