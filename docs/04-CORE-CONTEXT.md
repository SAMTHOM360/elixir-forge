# ElixirForge — Draft 1 Core Context (Codebase X-Ray)

> **Purpose:** Token-efficient, 100% factual architectural map of **Draft 1** (`main` @ `5307400`, ~13.6k LOC across 49 TS/TSX files). Read this once before any major refactor or feature so you do not waste turns probing the repo.

## 1. Runtime Stack, Toolchain & Constraints
- **Shell:** Electron `45.8.2` (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`) + React `19.2` + Tailwind CSS v4 + `lucide-react` + offline `monaco-editor` `0.58.0`.
- **Node / Build:** Node `v22.22.0`, `electron-vite` `6.0`, TypeScript `~5.9.3`. **Zero native C++ addons** (`better-sqlite3` / `node-pty` intentionally avoided per ADR-003).
- **Scripts:**
  - `npm run typecheck` -> `tsc --noEmit` on `tsconfig.node.json` & `tsconfig.web.json`
  - `npm test` -> compiles `tsconfig.test.json` into `.cache/tests/` & runs `node --test` (**37/37 pass**, 20 suites)
  - `npm run build` -> outputs `out/main/index.js`, `out/preload/index.js`, `out/renderer/`
  - `npm run dev` -> Vite HMR refreshes renderer only; **any `src/main/`, `src/core/` (used by main), or `src/preload/` change requires restarting `npm run dev`**.
- **Cross-OS Discipline:** Primary Ubuntu 22.04, secondary Windows 11. Use `node:path` for disk I/O, POSIX `/` for workspace-relative paths, and preserve `LF`/`CRLF` via `src/core/eol.ts`.

## 2. Module & File Map (Actual Draft 1 Inventory)
### Pure-TS Core (`src/core/` — Electron-free, unit-tested)
- `workspace-jail.ts` (522L): `normalizeRelPath()`, `isPathInsideRoot()`, `assertInsideJail()` (realpath symlink check), `buildFileTree()`, `readTextPreserveEol()`, `searchInWorkspace()`, `parseLineRanges()`, `sliceContentByLineRanges()`.
- `eol.ts` (26L): `detectEol()`, `applyEol()`.
- `staging-queue.ts` (244L): `StagingQueue` in-memory pending edits (`create`/`modify`/`delete`) with SHA-256 disk-conflict detection + atomic temp-file/rename apply via `CheckpointStore`.
- `checkpoints.ts` (205L): `CheckpointStore` storing binary snapshots in `<root>/.elixir-forge/checkpoints/<id>/` with exact-byte `restore()` (deletes newly created files).
- `adapter-loader.ts` (188L): loads & validates `adapters/*.json` (`SiteAdapter`, `detectRateLimitSignal()`).
- `block-parser.ts` (372L): parses `elixir-read`, `elixir-search`, `elixir-write`, `elixir-patch` (`<<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE`), supports body-header metadata (`path:`, `kind:`, `summary:`), `applyPatchHunks()`, `buildElixirPromptInstructions()`.
- `dom-scripts.ts` (307L): `buildInjectPromptScript()` (deep `shadowRoot` + `execCommand`/`InputEvent` + 900ms button polling) & `buildExtractResponseScript()` (`findLastByPriority`, sibling-header `<pre>` tag detection).
- `memory-store.ts` (358L): `MemoryStore` + `JsonFileMemoryStore` (`.elixir-forge/memory/state.json` atomic snapshot + `events.jsonl` append-only log per ADR-003).
- `handoff-brief.ts` (168L): `buildHandoffBrief()` (< 750 tokens default, priority-trims older events/files while preserving `goal`, `nextStep`, `activeError`).
- `api-router.ts` (642L): `ApiRouter` (`complete`, `completeStream` SSE + JSON fallback, `listModels`, `testProvider`, `compressHandoffBrief`, `compressErrorLog`), presets (`omniroute` @ `127.0.0.1:20128/v1`, `gemini`, `openrouter`, `groq`, `glm`, `custom`), `429`/`402`/`408`/`5xx`/network fallback, `401` short-circuit, `err.cause` unwrapping.
- `api-agent.ts` (446L): `runApiAgentTurn()` autonomous multi-step loop (up to 4–6 steps: `completeStream` -> `parseElixirBlocks` -> jailed `read`/`search` -> `StagingQueue` + `MemoryStore`).
- `command-guard.ts` (247L): `detectDefaultShell()`, `evaluateCommandRisk()` (`safe`/`caution`/`blocked` POSIX & PowerShell rules), single-use `ApprovalTokenStore` bound to `(command, cwd)`, `truncateCommandOutput()`.

### Electron Main & Preload (`src/main/`, `src/preload/`, `src/shared/`)
- `src/shared/ipc.ts` (566L): `IPC_CHANNELS`, all DTOs, and `ElixirApi` contract (`window.elixir`).
- `src/preload/index.ts` (182L): `contextBridge.exposeInMainWorld('elixir', api)`.
- `src/main/index.ts` (95L): creates `BrowserWindow`, registers all 6 IPC modules (`workspace`, `staging`, `memory`, `providers`, `terminal`, `tabs`).
- `src/main/ipc/`: `workspace.ts` (166L), `staging.ts` (128L, logs accept/reject/rollback to MemoryStore), `memory.ts` (136L), `providers.ts` (330L, `userData/providers.json` + Electron `safeStorage`, never inside workspace), `terminal.ts` (174L, `spawn` inside jailed `cwd` + `ApprovalTokenStore`), `tabs.ts` (141L).
- `src/main/tabs/`: `tab-manager.ts` (528L, `WebContentsView` with `persist:elixir-<id>` partitions, hibernation, `userData/tabs.json`, resolves `process.resourcesPath/adapters` when packaged), `cdp-bridge.ts` (221L, zero-dep Chrome port `9222` HTTP+WebSocket), `bridge-runner.ts` (450L, prompt inject, auto-nav from `/`/`/welcome`/`/apps` to `adapter.url`, `statusOnly` + `responseDigest` capture, `isInstructionExampleCommand()` guard).

### Renderer UI (`src/renderer/src/`)
- `App.tsx` (1,296L): central state container + 3-pane layout + header (`API Router`, `Handoff`, `Terminal`) + `watchAndCapture()` Auto-Capture/Auto-Reply loop.
- **Left Pane:** `WorkspacePane.tsx` (397L, tree, filter, context slice chips), `SharedMemoryPanel.tsx` (315L, collapsible Goal/Next/Error/Checklist/Decisions/Log).
- **Center Pane:** `WebTabsPane.tsx` (364L, tab strip + `API Chat` pill + `ResizeObserver` native view bounds), `BridgeComposer.tsx` (278L), `FilePreviewPane.tsx` (330L, right-click text-selection menu -> multi-range context slices), `ApiChatPane.tsx` (306L, SSE streaming chat), `MonacoDiffPane.tsx` (162L, lazy-loaded offline side-by-side diff), `SimpleDiffView.tsx` (181L).
- **Right Pane:** `StagingPane.tsx` (237L, pending queue + Accept/Reject + Checkpoints rollback).
- **Bottom & Modals:** `TerminalPane.tsx` (264L), `CommandApprovalModal.tsx` (117L), `HandoffModal.tsx` (360L), `ProvidersModal.tsx` (618L), `NewTabModal.tsx` (231L), `CdpAttachModal.tsx` (177L).

### Adapters, Packaging & Tests
- `adapters/`: `ai-studio.json`, `claude.json`, `qwen.json`, `glm.json`, `_template.json`.
- `electron-builder.yml`, `.github/workflows/build.yml` (`ubuntu-22.04` & `windows-latest`).
- `tests/`: `api-agent`, `api-router`, `command-guard`, `dom-scripts`, `memory-handoff`, `staging-diff`, `web-tab-core`, `workspace-jail` (8 suites, 37 assertions).

## 3. Core Data Flows & Non-Negotiable Invariants
1. **Native View Z-Order (`showingOverlay`):** Electron `WebContentsView` sits above DOM elements. `App.tsx` **must** include every overlay/modal/center-mode (`activeEdit`, `previewFile`, `apiChatActive`, `newTabModalOpen`, `cdpModalOpen`, `handoffModalOpen`, `providersModalOpen`, `pendingApproval`) inside `showingOverlay` so `WebTabsViewport` hides the native browser view cleanly.
2. **Folder Jail & Staging Gate:** Every FS read/search/write runs through `assertInsideJail()`. AI edits (from Web Tabs, Chrome CDP, Clipboard, or `ApiAgent`) **never** bypass `StagingQueue` + `CheckpointStore`.
3. **Multi-Slice Context Merging:** `FilePreviewPane` captures `window.getSelection()` via `[data-line]` rows (handling Chromium triple-click `endOffset === 0`), merges slices (`42-50, 90-112`) per `relPath`, and both `workspace.ts` and `bridge-runner.ts` merge duplicate `relPath` specs and prepend `Workspace root: <name>`.
4. **Live Web-Tab Quirks Solved in Draft 1:**
   - Claude's ProseMirror strips code-fence info strings and renders block tags in `<pre>` sibling headers; `adapters/claude.json` targets assistant bubbles before `main`, and `isInstructionExampleCommand()` blocks template placeholders (`src/path/to/file.ts`, `symbolName`).
   - AI Studio lands on `/welcome` or `/apps` after login; `adapters/ai-studio.json` points to `/prompts/new_chat`, uses exact `[aria-label='Run']` (avoiding `Run settings`), `dom-scripts.ts` pierces open `shadowRoot`s + polls 900ms, and `bridge-runner.ts` auto-redirects landing routes.
   - Node 22 `fetch()` hides socket failures (`ECONNREFUSED`) inside `err.cause` (`describeNetworkError()` unwraps it).
5. **Secrets & State Separation:** Workspace state lives in `<root>/.elixir-forge/{checkpoints,memory}/` (gitignored); API keys & tab cookies live strictly in Electron `userData` (`providers.json` encrypted via `safeStorage`, `tabs.json`, `chrome-cdp-profile/`).

## 4. Factual Draft 1 Baseline Limits (Where the App Stands Today)
- `App.tsx` (1,296L) owns nearly all renderer state directly (no store/context/hooks split yet).
- `FilePreviewPane` is a read-only `<pre>` viewer (not a full editable Monaco code editor).
- `StagingPane` requires manual Accept/Accept All clicks; no auto-apply toggle exists yet.
- `ApiAgent` (`src/core/api-agent.ts`) executes `read`/`search`/`patch`/`write` only — it is **not** wired to `terminal:run` / `CommandApprovalModal` yet.
- `TerminalPane` spawns one process per command (`node:child_process.spawn`) rather than a persistent interactive `node-pty` + `xterm.js` session.
- Only **Claude Web** and **AI Studio Chrome CDP** (plus **OpenRouter** API) have been GUI smoke-tested on Ubuntu 22; `qwen.json`/`glm.json` selectors and Windows 11 builds are unverified live.
