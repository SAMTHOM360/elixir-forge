# ElixirForge — Core Context (Codebase X-Ray)

> **Purpose:** Token-efficient, 100% factual architectural map of ElixirForge (**v2.3**, `main` @ `10b0f1c`). Read this once before any major refactor or feature so you do not waste turns probing the repo.

## 1. Runtime Stack, Toolchain & Constraints
- **Shell:** Electron `45.8.2` (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`) + React `19.2` + Tailwind CSS v4 + `lucide-react` + offline `monaco-editor` `0.58.0`.
- **Node / Build:** Node `v22.22.0`, `electron-vite` `6.0`, TypeScript `~5.9.3`. **Zero native C++ addons** (`better-sqlite3` / `node-pty` intentionally avoided per ADR-003).
- **Scripts:**
  - `npm run typecheck` -> `tsc --noEmit` on `tsconfig.node.json` & `tsconfig.web.json`
  - `npm test` -> compiles `tsconfig.test.json` into `.cache/tests/` & runs `node --test` (**52/52 pass**, 28 suites)
  - `npm run build` -> outputs `out/main/index.js`, `out/preload/index.js`, `out/renderer/`
  - `npm run dev` -> Vite HMR refreshes renderer only; **any `src/main/`, `src/core/` (used by main), or `src/preload/` change requires restarting `npm run dev`**.
- **Cross-OS Discipline:** Primary Ubuntu 22.04, secondary Windows 11. Use `node:path` for disk I/O, POSIX `/` for workspace-relative paths, and preserve `LF`/`CRLF` via `src/core/eol.ts`.

## 2. Module & File Map (Actual v2.3 Inventory)
### Pure-TS Core (`src/core/` — Electron-free, unit-tested)
- `workspace-jail.ts` (522L): `normalizeRelPath()`, `isPathInsideRoot()`, `assertInsideJail()` (realpath symlink check), `buildFileTree()`, `readTextPreserveEol()`, `searchInWorkspace()`, `parseLineRanges()`, `sliceContentByLineRanges()`.
- `eol.ts` (26L): `detectEol()`, `applyEol()`.
- `staging-queue.ts` (244L): `StagingQueue` in-memory pending edits (`create`/`modify`/`delete`) with SHA-256 disk-conflict detection + atomic temp-file/rename apply via `CheckpointStore`.
- `checkpoints.ts` (205L): `CheckpointStore` storing binary snapshots in `<root>/.elixir-forge/checkpoints/<id>/` with exact-byte `restore()` (deletes newly created files).
- `adapter-loader.ts`: loads & validates `adapters/*.json` (`SiteAdapter` incl. optional `maxInputChars`, `detectRateLimitSignal()`).
- `block-parser.ts`: legacy `elixir-*` block parser (kept for backward compatibility / tests).
- `tool-protocol.ts`: v2.1 `mcp_action` JSON call/result parser (fenced + balanced-brace raw-text fallback, strict 4-field envelope, rejects raw JSON arrays), `isProtocolTemplateCall()`, `formatMcpResults()`.
- `unified-diff.ts`: `applyExactEdits()` (sequential w/ `replaceAll`), `applyUnifiedDiffPatch()` (`@@` hunks), `formatSimpleUnifiedDiff()` (supports `dryRun`).
- `tool-registry.ts`: unified `ToolRegistry` housing all 9 built-ins (`read_file` w/ `head`/`tail`/`start_line`/`end_line`/`show_line_numbers`/virtual built-in skills, `write_file`, `edit_file`, `search_files`, `search_code`, `execute_command`, `attach_file`, `run_in_terminal`, `terminal_session`) + external MCP `<serverId>:<toolName>` tools + dual `stage` vs `auto-apply-checkpoint` modes.
- `init-prompt.ts`: `buildInitPrompt()` generating dynamic protocol/rules (`USER_RULES.md`, `AGENTS.md` or `CLAUDE.md`), git metadata, depth-2 tree, available tools, and discovered skills.
- `dom-scripts.ts`: `buildInjectPromptScript()` (deep `shadowRoot` + `execCommand`/`InputEvent` + 900ms button polling), `buildExtractResponseScript()` (`findLastByPriority`, sibling-header `<pre>` + `mcp_action` JSON detection), `resolveAttachmentType()`, `MAX_ATTACHMENT_BYTES` (20 MB), and `buildAttachFileScript()` (`DataTransfer` paste/drop + `<input type="file">` fallback + DOM confirmation).
- `terminal-sessions.ts`: zero-native-dep `TerminalSessionManager`, `LineRingBuffer` (2,000-line circular buffer), `resolveShellProfile()` (cross-OS), Folder Jail + `CommandGuard`, supporting `run_in_terminal` (`{ session_id }`) and `terminal_session` (`list`/`read`/`stop` SIGINT keeping session open/`close`).
- `mcp-client.ts`: zero-native-dep `McpClientManager` supporting `stdio` (newline-delimited JSON-RPC 2.0) and `http`/`sse` (`fetch()` + SSE `data:` parsing + `mcp-session-id`), `validateMcpServerConfig()` (blocks reserved `filesystem`/`command`/`internal`), `<serverId>:<toolName>` registration, and per-server `requireApproval` gating.
- `skills-loader.ts`: `loadSkills()` scanning `.agents/skills/*/SKILL.md` and `.codex/skills/*/SKILL.md` + read-only built-in virtual skills under `.elixir-forge/builtin-skills/` (`resolveBuiltinSkillFile()`).
- `memory-store.ts`: `MemoryStore` + `JsonFileMemoryStore` (`.elixir-forge/memory/state.json` atomic snapshot + `events.jsonl` append-only log per ADR-003).
- `handoff-brief.ts`: `buildHandoffBrief()` (< 750 tokens default, priority-trims older events/files while preserving `goal`, `nextStep`, `activeError`).
- `api-router.ts`: `ApiRouter` (`complete`, `completeStream` SSE + JSON fallback, `listModels`, `testProvider`, `compressHandoffBrief`, `compressErrorLog`), presets (`omniroute` @ `127.0.0.1:20128/v1`, `gemini`, `openrouter`, `groq`, `glm`, `custom`), `429`/`402`/`408`/`5xx`/network fallback, `401` short-circuit, `err.cause` unwrapping.
- `api-agent.ts`: `runApiAgentTurn()` autonomous multi-step loop powered by `ToolRegistry` + `mcp_action` JSON + `loadSkills()` (supports `read`/`search`/`edit`/`write`, guarded `execute_command`, `run_in_terminal`, `terminal_session`, and read-only MCP calls; blocks unapproved non-read-only MCP calls).
- `command-guard.ts`: `detectDefaultShell()`, `evaluateCommandRisk()` (`safe`/`caution`/`blocked` POSIX & PowerShell rules), single-use `ApprovalTokenStore` bound to `(command, cwd)`, `truncateCommandOutput()`.

### Electron Main & Preload (`src/main/`, `src/preload/`, `src/shared/`)
- `src/shared/ipc.ts` (566L): `IPC_CHANNELS`, all DTOs, and `ElixirApi` contract (`window.elixir`).
- `src/preload/index.ts` (182L): `contextBridge.exposeInMainWorld('elixir', api)`.
- `src/main/index.ts`: creates `BrowserWindow`, registers all IPC modules (`workspace`, `staging`, `memory`, `providers`, `terminal`, `tools`, `mcp`, `tabs`), syncs MCP servers non-blockingly on startup, disposes terminal sessions on workspace change & `before-quit`, and disposes MCP clients on `before-quit`.
- `src/main/tool-runtime.ts`: shared `ToolRegistry` singleton, `editExecutionMode` (`stage` vs `auto-apply-checkpoint`), `runSafeWorkspaceCommand()`, `runTerminalSessionCommand()`, `manageTerminalSession()`, and `TOOLS_*` IPC handlers (incl. `TOOLS_APPROVE_EXECUTE` supporting `callName` & `toolArgs` for `execute_command`, `run_in_terminal`, and external MCP tools).
- `src/main/terminal/sessions.ts`: singleton wrapper around `@core/terminal-sessions` (`getSharedTerminalSessionManager()`, `disposeAllTerminalSessions()`).
- `src/main/ipc/`: `workspace.ts`, `staging.ts` (logs accept/reject/rollback to MemoryStore), `memory.ts`, `providers.ts` (`userData/providers.json` + Electron `safeStorage`, wired to `runTerminalSessionCommand`, `manageTerminalSession`, `isMcpApprovalRequired`), `terminal.ts` (`spawn` inside jailed `cwd` + `ApprovalTokenStore`), `mcp.ts` (`userData/mcp.json` mode `0o600`, atomic rename, `mcp:*` & `skills:list` IPC), `tabs.ts`.
- `src/main/tabs/`: `tab-manager.ts` (`WebContentsView` with `persist:elixir-<id>` partitions, hibernation, `userData/tabs.json`, resolves `process.resourcesPath/adapters` when packaged), `cdp-bridge.ts` (zero-dep Chrome port `9222` HTTP+WebSocket), `bridge-runner.ts` (init prompt w/ skills + all 9 tools, `attachFileToTarget()`, automatic `.txt` overflow attachment into `.elixir-forge/cache/overflow-{init,result}.txt` when exceeding `adapter.maxInputChars` / 25k, auto-nav from `/`/`/welcome`/`/apps` to `adapter.url`, `statusOnly` + `responseDigest` capture, `ToolRegistry` execution + approval queueing for `execute_command`, `run_in_terminal`, and non-read-only MCP calls).

### Renderer UI (`src/renderer/src/`)
- `App.tsx` (~490L): lean layout & composition shell + header (`API Router`, `MCP & Skills`, `Handoff`, `Terminal`) + `showingOverlay` guard.
- `hooks/`: `useWorkspaceStaging.ts` (tree, context slices, file preview/editor staging, checkpoints, memory), `useBridgeTabs.ts` (adapters, tabs, CDP attach, `watchAndCapture()`), `useApiAgentChat.ts` (API Agent streaming chat + provider count), `useTerminalAndApproval.ts` (terminal drawer + `CommandApprovalModal` execution).
- **Left Pane:** `WorkspacePane.tsx` (397L, tree, filter, context slice chips), `SharedMemoryPanel.tsx` (315L, collapsible Goal/Next/Error/Checklist/Decisions/Log).
- **Center Pane:** `WebTabsPane.tsx` (364L, tab strip + `API Chat` pill + `ResizeObserver` native view bounds), `BridgeComposer.tsx` (278L), `FilePreviewPane.tsx` (lazy-loads `MonacoCodeEditor.tsx`, editable offline Monaco with context-line decorations, right-click selection menu -> multi-range slices, sensitive read-only lock, `Revert`, `Stage Edit` / `Ctrl+S`, `Save + Checkpoint`), `ApiChatPane.tsx` (306L, SSE streaming chat), `MonacoDiffPane.tsx` (162L, lazy-loaded offline side-by-side diff), `SimpleDiffView.tsx` (181L).
- **Right Pane:** `StagingPane.tsx` (pending queue + `Review Diff` / `Auto-Apply (Checkpoint)` editMode toggle + Accept/Reject + Checkpoints rollback).
- **Bottom & Modals:** `TerminalPane.tsx`, `CommandApprovalModal.tsx` (handles `execute_command`, `run_in_terminal`, and non-read-only MCP tool approvals), `HandoffModal.tsx`, `ProvidersModal.tsx`, `McpModal.tsx` (MCP Servers + Skills tabs), `NewTabModal.tsx`, `CdpAttachModal.tsx`.

### Adapters, Packaging & Tests
- `adapters/`: `ai-studio.json`, `chatgpt.json`, `claude.json`, `deepseek.json`, `gemini.json`, `glm.json`, `qwen.json`, `_template.json` (all starter adapters have tuned `maxInputChars`).
- `electron-builder.yml`, `.github/workflows/build.yml` (`ubuntu-22.04` & `windows-latest`).
- `tests/`: `api-agent`, `api-router`, `command-guard`, `dom-scripts`, `mcp-skills`, `memory-handoff`, `staging-diff`, `terminal-sessions`, `tool-engine`, `web-tab-core`, `workspace-jail` (11 test files, 28 suites, **53/53 pass**).

## 3. Core Data Flows & Non-Negotiable Invariants
1. **Native View Z-Order (`showingOverlay`):** Electron `WebContentsView` sits above DOM elements. `App.tsx` **must** include every overlay/modal/center-mode (`activeEdit`, `previewFile`, `apiChatActive`, `newTabModalOpen`, `cdpModalOpen`, `handoffModalOpen`, `providersModalOpen`, `mcpModalOpen`, `pendingApproval`) inside `showingOverlay` so `WebTabsViewport` hides the native browser view cleanly.
2. **Folder Jail & Staging Gate:** Every FS read/search/write runs through `assertInsideJail()`. AI edits (from Web Tabs, Chrome CDP, Clipboard, or `ApiAgent`) **never** bypass `StagingQueue` + `CheckpointStore`.
3. **Multi-Slice Context Merging:** `FilePreviewPane` captures `window.getSelection()` via `[data-line]` rows (handling Chromium triple-click `endOffset === 0`), merges slices (`42-50, 90-112`) per `relPath`, and both `workspace.ts` and `bridge-runner.ts` merge duplicate `relPath` specs and prepend `Workspace root: <name>`.
4. **Live Web-Tab Quirks Solved in Draft 1:**
   - Claude's ProseMirror strips code-fence info strings and renders block tags in `<pre>` sibling headers; `adapters/claude.json` targets assistant bubbles before `main`, and `isInstructionExampleCommand()` blocks template placeholders (`src/path/to/file.ts`, `symbolName`).
   - AI Studio lands on `/welcome` or `/apps` after login; `adapters/ai-studio.json` points to `/prompts/new_chat`, uses exact `[aria-label='Run']` (avoiding `Run settings`), `dom-scripts.ts` pierces open `shadowRoot`s + polls 900ms, and `bridge-runner.ts` auto-redirects landing routes.
   - Node 22 `fetch()` hides socket failures (`ECONNREFUSED`) inside `err.cause` (`describeNetworkError()` unwraps it).
5. **Secrets & State Separation:** Workspace state lives in `<root>/.elixir-forge/{checkpoints,memory,cache}/` (gitignored); API keys, MCP server configs/headers/env, & tab cookies live strictly in Electron `userData` (`providers.json` encrypted via `safeStorage`, `mcp.json` mode `0o600`, `tabs.json`, `chrome-cdp-profile/`).

## 4. Factual v2.4 Baseline Limits
- `TerminalPane` UI drawer runs one process per command (AI tools use `TerminalSessionManager` with persistent pipes & 2,000-line ring buffer; interactive `xterm.js` + `node-pty` optional later).
- `ApiAgent` executes safe `execute_command` / `run_in_terminal` / `terminal_session` and read-only MCP tools, and rejects `caution`/non-read-only calls (Web Tab / CDP flow opens `CommandApprovalModal`).
- `ApiRouter.suggestHealedSelector()` is implemented and unit-tested, but not yet wired to an automatic UI repair button on live selector failures.
- Live GUI verification is still pending for v2.2 `DataTransfer` attachment/overflow, v2.3 `McpModal` / external MCP servers, v2.4 editable `MonacoCodeEditor` + new `chatgpt`/`gemini`/`deepseek` adapters, `qwen.json`/`glm.json` selectors, and Windows 11 builds (`SIGINT`/`taskkill`).
