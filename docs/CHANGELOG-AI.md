# ElixirForge — AI Handoff Changelog (Newest Entry at TOP)

> Read only the top 40 lines to catch up quickly. Always prepend new entries directly below the template divider.

## Entry Template
### YYYY-MM-DD | <AI Name / Tool> | Section(s): <01, 02...>
- **Files:** `path/a`, `path/b`
- **Summary:** 1–3 concise bullets of what changed and why.
- **Cross-Deps Impacted:** None | `<contract>` -> check `<section>`
- **Verified:** Ubuntu 22 [ ] | Win 11 [ ] | Unit Tests/Typecheck [ ]
- **Next Step:** Exact next action for the incoming AI.

---

### 2027-01-02 | Gemini (via webcode) | Section(s): 05, 02, 03, v2.1 (ElixirBrain Integration Step 2.1)
- **Files:** `src/core/{memory-store,tool-registry}.ts`, `src/main/{tool-runtime,tabs/bridge-runner}.ts`, `src/main/ipc/{workspace,staging}.ts`, `tests/{tool-engine,staging-diff}.test.ts`, `docs/{01-STATUS,03-DEPENDENCIES,07-ELIXIRBRAIN-INTEGRATION-ROADMAP,CHANGELOG-AI}.md`
- **Summary:**
  - Instrumented `WORKSPACE_READ_FILE`, `WORKSPACE_BUILD_CONTEXT` (`src/main/ipc/workspace.ts`), and `BridgeRunner.sendPrompt` context injections (`src/main/tabs/bridge-runner.ts`) to record SHA-256 + AST `symbolSha256` via `markFileRead(..., { includeSymbolHash: true })` for non-sensitive files.
  - Added `onFileRead` / `onFileEdited` callbacks on `ToolExecutionContext` (`src/core/tool-registry.ts`), exported `recordBrainFileRead()` / `recordBrainFileEdited()` (`src/main/tool-runtime.ts`), and defaulted `BrainMemoryStore.recordFiles` (`src/core/memory-store.ts`) to `{ includeSymbolHash: true }` with `skipBrainFreshness` deduplication across `read_file` and `auto-apply-checkpoint`.
  - Added `syncStagingAcceptFreshness()` and `syncCheckpointRestoreFreshness()` (`src/core/memory-store.ts`), wired into `STAGING_ACCEPT` (`editor` -> `'user'`, AI -> `'ai'`, `delete` -> `forgetFile()`) and `CHECKPOINT_RESTORE` (restored -> `'user'`, removed -> `forgetFile()`) in `src/main/ipc/staging.ts`, and added unit tests in `tests/tool-engine.test.ts` & `tests/staging-diff.test.ts`.
- **Cross-Deps Impacted:** `05-memory-handoff` (`RecordFilesOptions`, `syncStagingAcceptFreshness`, `syncCheckpointRestoreFreshness`), `v2.1-tool-engine` (`ToolExecutionContext` freshness hooks, `recordBrainFileRead`/`Edited`) -> updated `docs/03-DEPENDENCIES.md`.
- **Verified:** Ubuntu 22 [x] (`npm run typecheck`, `npm test` + `node --test` **86/86** Forge + **30/30** Brain = **116/116**, `npm run build` clean) | Win 11 [ ] | Unit Tests/Typecheck [x]
- **Next Step:** Execute **Step 2.2** in `docs/07-ELIXIRBRAIN-INTEGRATION-ROADMAP.md` (unified cross-engine canonical turn persistence & `unifiedMessages` UI hydration).

### 2027-01-02 | Gemini (via webcode) | Section(s): 05 (ElixirBrain Integration Step 1.3)
- **Files:** `src/shared/ipc.ts`, `src/preload/index.ts`, `src/main/ipc/memory.ts`, `src/core/memory-store.ts`, `tests/memory-handoff.test.ts`, `docs/{01-STATUS,03-DEPENDENCIES,07-ELIXIRBRAIN-INTEGRATION-ROADMAP,CHANGELOG-AI}.md`
- **Summary:**
  - Added 24 typed `BRAIN_*` IPC channels, DTOs (`BrainSummaryDto`, `BrainEventDto`, `BrainEventStreamDto`, `BrainFactDto`, `BrainTaskDto`, `BrainFreshnessDto`, `BrainFreshnessEntryDto`, `BrainRepoMapDto`, `BrainCompiledContextDto`, `BrainEventNameDto`), and `onBrainEvent` push subscription across `src/shared/ipc.ts`, `src/preload/index.ts`, and `src/main/ipc/memory.ts`.
  - Refactored `src/core/memory-store.ts` into `BrainMemoryStore` (per ADR-003, keeping `JsonFileMemoryStore` as a deprecated alias for existing tests) backed solely by `.elixir-brain/` (`CanonicalEventLog`, `BiTemporalLedger`, `FileFreshnessIndex`, and `forge-state.json` UI metadata) with zero `.elixir-forge/memory/` writes and automatic hydration of Step 1.2 migrated tasks/facts.
  - Wired `getSharedMemoryStore()` in `src/main/ipc/memory.ts` to share `BrainManager`'s live `ElixirBrain` instance via `resolveBrain` and updated `tests/memory-handoff.test.ts` (keeping `tests/api-agent.test.ts` and `tests/tool-engine.test.ts` green).
- **Cross-Deps Impacted:** `05-memory-handoff` (`BrainMemoryStore`, `MemoryStore`), `elixir-brain` (`BRAIN_*` IPC contract & DTOs) -> updated `docs/03-DEPENDENCIES.md`.
- **Verified:** Ubuntu 22 [x] (`npm run typecheck`, `npm test` + `node --test` **84/84** Forge + **30/30** Brain = **114/114**, `npm run build` clean) | Win 11 [ ] | Unit Tests/Typecheck [x]
- **Next Step:** Execute **Step 2.1** in `docs/07-ELIXIRBRAIN-INTEGRATION-ROADMAP.md` (universal SHA-256 + AST `symbolSha256` freshness instrumentation in `workspace.ts`, `staging.ts`, `tool-registry.ts`, `tool-runtime.ts`, and `bridge-runner.ts`).

### 2027-01-02 | Gemini (via webcode) | Section(s): 05, 02, 08 (ElixirBrain Integration Step 1.2)
- **Files:** `src/core/brain-migration.ts`, `src/main/brain-manager.ts`, `src/main/index.ts`, `src/main/ipc/workspace.ts`, `src/shared/ipc.ts`, `src/core/workspace-jail.ts`, `.gitignore`, `electron.vite.config.ts`, `tests/brain-migration.test.ts`, `docs/{01-STATUS,03-DEPENDENCIES,07-ELIXIRBRAIN-INTEGRATION-ROADMAP,CHANGELOG-AI}.md`
- **Summary:**
  - Added pure, jail-checked, idempotent `migrateLegacyMemoryToBrain()` (`src/core/brain-migration.ts`) migrating legacy `.elixir-forge/memory/{state.json,events.jsonl}` into `.elixir-brain/` once (`goal`/`nextStep`/`checklist` -> `TaskDagStore`, `activeError` + reverse-chronological `decisions` -> `BiTemporalLedger`, existing normalized files -> `FileFreshnessIndex` w/ `symbolSha256`, corrupt-tolerant `events.jsonl` -> `CanonicalEventLog`) with `.migrated-from-forge-v1` marker and non-empty-brain protection.
  - Added `BrainManager` singleton (`src/main/brain-manager.ts`) serializing open/close lifecycle, forwarding all `BrainEventMap` events over `IPC_CHANNELS.BRAIN_EVENT`, wired into `src/main/index.ts` and awaited `onWorkspaceChanged(newRootReal)` in `src/main/ipc/workspace.ts`; ignored `.elixir-brain` in `workspace-jail.ts` and `.gitignore`.
  - Caught and fixed `electron-vite 6` externalization: added `main.build.externalizeDeps.exclude: ['elixir-brain', 'web-tree-sitter']` in `electron.vite.config.ts` so `out/main/index.js` (`803.23 kB`, 63 modules) bundles `ElixirBrain` + `WasmAstLoader` inline with only `electron` and `node:*` / `url` requires.
- **Cross-Deps Impacted:** `elixir-brain` (`BrainManager`, `migrateLegacyMemoryToBrain`, `BRAIN_EVENT`), `02-workspace-jail` (`.elixir-brain` ignored) -> updated `docs/03-DEPENDENCIES.md`.
- **Verified:** Ubuntu 22 [x] (`npm run typecheck`, `npm test` **83/83** Forge + **30/30** Brain = **113/113**, `npm run build` clean, `out/main/index.js` bundle inspected) | Win 11 [ ] | Unit Tests/Typecheck [x]
- **Next Step:** Execute **Step 1.3** in `docs/07-ELIXIRBRAIN-INTEGRATION-ROADMAP.md` (`brain:*` IPC contract + Brain-backed `MemoryStore` bridge in `src/main/ipc/memory.ts` & `src/core/memory-store.ts`).

### 2027-01-02 | Gemini (via webcode) | Section(s): 05, 08 (ElixirBrain Integration Step 1.1)
- **Files:** `package.json`, `package-lock.json` (removed `packages/elixir-brain/package-lock.json`), `electron-builder.yml`, `electron.vite.config.ts`, `src/core/brain-wasm-paths.ts`, `src/main/wasm-paths.ts`, `tests/brain-wasm-paths.test.ts`, `docs/{01-STATUS,03-DEPENDENCIES,07-ELIXIRBRAIN-INTEGRATION-ROADMAP,CHANGELOG-AI}.md`
- **Summary:**
  - Linked `packages/elixir-brain` as an npm workspace (`"elixir-brain": "^0.1.0"`), removed the duplicate nested lockfile, added `build:brain` / `test:brain`, and chained `build:brain` into `typecheck`, `test`, and `build` so fresh CI clones build `dist/` automatically.
  - Configured `electron-builder.yml` `extraResources` to ship `web-tree-sitter.wasm` + only the 6 supported grammars (`typescript`, `tsx`, `javascript`, `python`, `go`, `rust`) under `resources/wasm/`, and added `ssr: { noExternal: ['elixir-brain', 'web-tree-sitter'] }` in `electron.vite.config.ts`.
  - Added `resolveWasmOptionsFromEnv()` (`src/core/brain-wasm-paths.ts`), `resolvePackagedWasmOptions()` / `createStandaloneElixirBrain()` (`src/main/wasm-paths.ts`), and `tests/brain-wasm-paths.test.ts`; verified Vite 7 CJS SSR bundle (`422.52 kB`, `import.meta.url` shimmed via `pathToFileURL`, `buildRepoMap()` working w/ and w/o explicit WASM overrides).
- **Cross-Deps Impacted:** Added `elixir-brain` workspace + `wasm/` `extraResources` -> updated `docs/03-DEPENDENCIES.md`.
- **Verified:** Ubuntu 22 [x] (`npm run typecheck`, `npm test` **80/80** Forge + **30/30** Brain = **110/110**, `npm run build` clean; live `electron-builder` packaging pending) | Win 11 [ ] | Unit Tests/Typecheck [x]
- **Next Step:** Execute **Step 1.2** in `docs/07-ELIXIRBRAIN-INTEGRATION-ROADMAP.md` (`BrainManager` lifecycle + 1-time legacy `.elixir-forge/memory/` migration).

### 2027-01-02 | Architecture & Handoff | Section(s): 05, 01 (Priority #1: ElixirBrain Integration Roadmap)
- **Files:** `docs/07-ELIXIRBRAIN-INTEGRATION-ROADMAP.md`, `docs/01-STATUS.md`, `docs/sections/05-memory-handoff.md`, `docs/CHANGELOG-AI.md`
- **Summary:**
  - Locked architectural plan for replacing soft-launched `JsonFileMemoryStore` with a **standalone, single-install integration of `ElixirBrain`** inside `ElixirForge` (Decision 1: `packages/elixir-brain/` npm workspace + `electron-builder.yml` WASM `extraResources`; Decision 2: `.elixir-brain/` as single source of truth w/ 1-time migration from `.elixir-forge/memory/`; Decision 3: upgraded `BrainMemoryPanel` + `BrainInspectorModal` + `SwarmInspectorModal` respecting `showingOverlay` and `StagingQueue`/`CheckpointStore`).
  - Broken into **5 small, quota-safe phases (12 granular steps)** in `docs/07-ELIXIRBRAIN-INTEGRATION-ROADMAP.md` with source-location & VS Code workspace instructions (`.../GIT CODES/elixir-brain` -> `packages/elixir-brain/`).
- **Cross-Deps Impacted:** Planning docs only (`05-memory-handoff` revamp queued).
- **Verified:** Ubuntu 22 [ ] (Docs update only; no code modified yet) | Win 11 [ ] | Unit Tests/Typecheck [ ]
- **Next Step:** Copy updated `docs/` into real git-rooted `.../GIT CODES/elixir-forge` (`unified-memory-harness`), place `.../GIT CODES/elixir-brain` (clean copy) at `packages/elixir-brain/`, open VS Code on `elixir-forge` only, and execute **Step 1.1**.

### 2027-01-01 | Gemini | Section(s): 01, 04, v3 Milestone 2D.1 (CDP-First Group Auth, Auto-Login/Sync, Full Purge & Claude Model/Effort Fix)
- **Files:** `src/core/{account-profiles,ghost-cdp,dom-scripts}.ts`, `src/main/tabs/{tab-manager,ghost-cdp-manager}.ts`, `src/main/ipc/tabs.ts`, `src/shared/ipc.ts`, `src/preload/index.ts`, `src/renderer/src/{App,hooks/useBridgeTabs}.ts`, `src/renderer/src/components/{ProvidersDropdown,WebTabsPane,ProfileManagerModal,AboutModal}.tsx`, `adapters/claude.json`, `tests/{ghost-cdp,account-profiles}.test.ts`, `README.md`, `docs/*`
- **Summary:**
  - Implemented **CDP-first group auth** (`AccountProfileRecord.cdpAuthEstablishedAt`), strict `CDP → Electron` cookie jump + sibling tab reload, **Google Sign-In interception** confirmation modal (`isGoogleSignInUrl`), **15-day non-Google session expiry guard** (`isSessionExpiryWarningDue`), and moved tab edit actions into `ProvidersDropdown`.
  - Fixed Linux/Electron `WebContentsView` modal overlap by detaching (`removeChildView`) + zeroing bounds when hidden in `TabManager.syncViewportAttachment()`, and made **Delete Group** / **Delete Tab** purge associated `Partitions/`, `chrome-ghost-profiles/`, and `engine-controls.json` data.
  - Added **auto-sync / auto-close** polling (`isLoginCompleteOnTarget`) in `GhostCdpManager.launchLoginWindow()` and one-time auto-login/sync on selecting AI Studio tabs (staying manual after 5m idle sleep).
  - Fixed **Claude live Model/Effort DOM dispatch (2D.1)** across wide hover submenus (`More models`, `Effort`) and narrow inline Radix menus (`menuitemradio`, `triggerHover`, `Sonnet 5` vs `Sonnet 5.6` boundary matching).
- **Cross-Deps Impacted:** `04-web-tab-bridge` (`AccountProfileDto.cdpAuthEstablishedAt`, `GoogleLoginInterceptDto`, `tabs:dismiss-session-warning`, `tabs:google-login-intercepted`, `tabs:continue-google-login`) -> updated `docs/03-DEPENDENCIES.md`.
- **Verified:** Ubuntu 22 [~] (Code/build verified; Claude Model/Effort & auto-login ready for live restart test) | Win 11 [ ] | Unit Tests/Typecheck [x] (`npm run typecheck`, `npm test` 78/78 PASS, `npm run build` clean)
- **Next Step:** Live-verify Claude `Model`/`Effort` in `npm run dev`, stabilize Split View layout, then run Win 11 smoke tests and merge `exp/native-ua-google-login` -> `main`.

### 2026-12-31 | Gemini (via webcode) | Section(s): 01, 04, v3 Milestone 2D.2 & 2D.3 (ChatGPT & DeepSeek Live Capture + Controls)
- **Files:** `adapters/{chatgpt,deepseek}.json`, `src/core/{adapter-loader,dom-scripts}.ts`, `src/main/tabs/{bridge-runner,tab-manager}.ts`, `src/renderer/src/components/UnifiedChatPane.tsx`, `src/shared/ipc.ts`, `docs/CHANGELOG-AI.md`
- **Summary:**
  - **ChatGPT (2D.2):** Initialized hidden `WebContentsView` tabs with `1024×768` bounds in `tab-manager.ts`, made `browserExtractResponse()` resilient when hidden, added `[data-markdown-text-style='assistant-message']` & `[data-chatgpt-assistant-response]` selectors for ChatGPT's 2026 `codex_webview` DOM, guarded `detectRateLimitSignal()` against matching our own `# ElixirForge Tool Protocol` text, and handled `Think` across wide `aria-pressed` buttons, `+` popover menu (`Thinking For detailed answers`), and `Remove Thinking` chips (`live verified`).
  - **DeepSeek (2D.3):** Added exact `sendButton` (`div[role='button'].ds-button--primary.ds-button--filled.ds-button--circle`), widened `findThinkingToggle()` for `div.ds-toggle-button[aria-pressed]` (`Deep thinking`), and added `supportsSearchToggle` / `searchLabel` (`Smart Search`) across `adapter-loader.ts`, `ipc.ts`, `dom-scripts.ts`, and `UnifiedChatPane.tsx` (`live verified`).
- **Cross-Deps Impacted:** `04-web-tab-bridge` (`SiteAdapterControls.supportsSearchToggle` / `searchLabel` / `selectors.searchToggle` / `selectors.thinkingMenuTrigger`, `EngineControlValuesDto.searchEnabled`).
- **Verified:** Ubuntu 22 [x] (Live verified ChatGPT + DeepSeek; `typecheck` PASS, `npm test` 66/66 PASS, `build` clean) | Win 11 [ ] | Unit Tests/Typecheck [x]
- **Next Step:** Verify remaining adapters (`Claude`, `Qwen`, `GLM`, `Gemini Web`) or merge `exp/native-ua-google-login` -> `main` and begin Self-Hosting Milestone.

### 2026-12-30 | Gemini (via webcode) | Section(s): 04 (Ghost Chrome Tab Parking, 5m Idle Timeout & Keep-Alive Heartbeat)
- **Files:** `src/core/ghost-cdp.ts`, `src/main/tabs/cdp-bridge.ts`, `src/main/tabs/ghost-cdp-manager.ts`, `src/main/tabs/bridge-runner.ts`, `tests/ghost-cdp.test.ts`, `docs/01-STATUS.md`, `docs/CHANGELOG-AI.md`
- **Summary:**
  - Added `about:blank` Tab Parking (`activateCdpTarget` via `Target.activateTarget` + loopback HTTP fallback, `document.activeElement.blur()`, and `excludeIds` on `chooseBestCdpTarget`) with independent `interactiveOps` tracking and a 600ms post-action grace window so AI Studio stays `visibilityState = "hidden"` during streaming and idle without freezing Angular `Zone.js`.
  - **Live Verified on Ubuntu 22:** `VizCompositorTh` dropped from `72.8%` to `0.0%` (`~0.3%` idle renderer, `~2.0%` post-reply), zero Xvfb, zero taskbar icon, zero BotGuard `[7]`.
  - Extended `GHOST_IDLE_TIMEOUT_MS` from `90s` to `5 min` and added a `45s` zero-render CDP keep-alive tick (`evalInCdpTarget(wsUrl, '1', 2000)`) while `activeOps > 0` so Chrome never discards a parked tab during long 10–15 min runs.
- **Cross-Deps Impacted:** None (backwards-compatible optional `excludeIds` parameter on `chooseBestCdpTarget`).
- **Verified:** Ubuntu 22 [x] (Tab Parking live `top -H` verified; 5m timeout + keep-alive pending smoke test) | Win 11 [ ] | Unit Tests/Typecheck [x]
- **Next Step:** Commit the full WIP set (includes `aistudio-network-observer.ts` / `aistudio-rpc.ts` dependency) and continue Milestone 2D.

### 2026-12-28 | Gemini (via webcode) | Section(s): 01, 04, 06, v3 Milestone 2C (Ghost Rollback to Real CDP + Per-Backend Model/Thinking/Temperature Controls)
- **Files:** `src/core/adapter-loader.ts`, `adapters/{ai-studio,claude,chatgpt}.json`, `src/core/dom-scripts.ts`, `src/shared/ipc.ts`, `src/preload/index.ts`, `src/main/tabs/bridge-runner.ts`, `src/main/ipc/{tabs,providers}.ts`, `src/core/api-agent.ts`, `src/renderer/src/hooks/useApiAgentChat.ts`, `src/renderer/src/components/UnifiedChatPane.tsx`, `src/renderer/src/App.tsx`, `tests/dom-scripts.test.ts`, `docs/*` (removed `src/core/ghost-cdp.ts`, `src/main/tabs/ghost-cdp-manager.ts`, `tests/ghost-cdp.test.ts`)
- **Summary:**
  - Rolled back Headless Ghost Chrome (`ghost-cdp*`, `GHOST_*` IPC) back to lightweight Real System Chrome CDP (`launchSystemChromeForCdp` on port 9222, full GPU VSync, zero idle CPU spikes).
  - Extended `SiteAdapter` (`SiteAdapterControls`: `models`, `thinkingMode`, `thinkingLevels`, `supportsTemperature`, `supportsSystemPrompt`, `selectors`) and populated `ai-studio.json`, `claude.json`, and `chatgpt.json`; added shadowRoot-piercing `buildReadEngineControlsScript` and `buildApplyEngineControlsScript` in `dom-scripts.ts` + unit tests in `tests/dom-scripts.test.ts`.
  - Added `ENGINE_CONTROLS_*` IPC + atomic `userData/engine-controls.json` persistence, contextual `Model ▾`, `Think` / `Effort ▾`, `Temp`, and `System` controls in `UnifiedChatPane.tsx` (with `showingOverlay` tracking), and `modelOverride`/`temperature`/`systemPrompt` forwarding in `ApiAgent`.
- **Cross-Deps Impacted:** `04-web-tab-bridge` (`SiteAdapterControls`, `engine-controls:*` IPC; removed `ghost:*`) and `06-api-router` (`ApiAgentRunInputDto` optional `modelOverride`/`temperature`/`systemPrompt`) -> updated `docs/03-DEPENDENCIES.md`.
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 54/54 in 725ms, `build` clean) | Win 11 [ ] | Unit Tests/Typecheck [x]
- **Next Step:** Live-verify Real Chrome CDP + Milestone 2C contextual controls in `npm run dev`, then commit & merge when ready.

### 2026-12-28 | Gemini (via webcode) | Section(s): 04, v3 Milestone 2B Complete (BotGuard [7] Solved in Ghost Headless Chrome)
- **Files:** `src/main/tabs/cdp-bridge.ts`, `src/main/tabs/ghost-cdp-manager.ts`, `src/main/tabs/bridge-runner.ts`, `docs/06-V3-UNIFIED-CHAT-ROADMAP.md`, `docs/01-STATUS.md`, `docs/CHANGELOG-AI.md`
- **Summary:**
  - Enabled SwiftShader WebGL inside `--headless=new` (`--use-gl=angle`, `--use-angle=swiftshader`, `--enable-webgl`, `--enable-unsafe-swiftshader`, `--ignore-gpu-blocklist`) — eliminates Google AI Studio BotGuard `[7, Permission denied]` without Xvfb or any visible Chrome window.
  - Added cross-OS `resolveCleanChromeUserAgent()` (launch-time `--user-agent` without `HeadlessChrome` across iframes/workers) and `applyCleanScreenMetrics()` (`1280x900` via CDP + `--ozone-override-screen-size=1280,900`).
  - Hardened SPA hydration timing: `GhostCdpManager.runSync()` waits until `hasInput` is mounted before marking `Ghost Ready`, and `BridgeRunner.sendPrompt()` retries up to 3x on transient `Input element not found`.
  - **Live Verified on Ubuntu 22:** AI Studio replied cleanly (`Hello! How can I help you with your workspace today?` in 5.1s) directly in Unified Chat with zero taskbar icon and zero `[7, Permission denied]`.
- **Cross-Deps Impacted:** None (internal implementation in `cdp-bridge.ts`, `ghost-cdp-manager.ts`, `bridge-runner.ts`).
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 61/61, `build` clean, live AI Studio reply verified) | Win 11 [ ] | Unit Tests/Typecheck [x]
- **Next Step:** Execute `docs/06-V3-UNIFIED-CHAT-ROADMAP.md` **Milestone 2C — Per-Backend Model, Thinking / Effort & Temperature Controls**.

### 2026-12-28 | Gemini (via webcode) | Section(s): 04, v3 Milestone 2B WIP (Ghost Headless Chrome + Cookie Sync + Chrome Login)
- **Files:** `src/core/ghost-cdp.ts`, `src/main/tabs/cdp-bridge.ts`, `src/main/tabs/ghost-cdp-manager.ts`, `src/main/tabs/tab-manager.ts`, `src/main/tabs/bridge-runner.ts`, `src/main/ipc/tabs.ts`, `src/main/index.ts`, `src/shared/ipc.ts`, `src/preload/index.ts`, `src/renderer/src/hooks/useBridgeTabs.ts`, `src/renderer/src/components/ProvidersDropdown.tsx`, `src/renderer/src/components/UnifiedChatPane.tsx`, `src/renderer/src/App.tsx`, `tests/ghost-cdp.test.ts`, `docs/06-V3-UNIFIED-CHAT-ROADMAP.md`, `docs/01-STATUS.md`, `docs/03-DEPENDENCIES.md`, `docs/CHANGELOG-AI.md`
- **Summary:**
  - Added pure-TS `src/core/ghost-cdp.ts` (`serializeElectronCookiesForCdp`, `hasAuthenticatedCookies`, `sanitizeHeadlessUserAgent`, `detectAuthRedirectUrl`, `chooseBestCdpTarget`, `GhostStateRegistry`) and 8 unit tests in `tests/ghost-cdp.test.ts`.
  - Extended `cdp-bridge.ts` with `findFreeLoopbackPort`, `createCdpTarget`, `sendCdpCommand`, `setCdpCookies`, `getCdpCookies`, `applyCleanChromeUserAgentOverride`, and `navigateCdpTarget`.
  - Added `GhostCdpManager` (`--headless=new`, loopback CDP, per-account `chrome-ghost-profiles/<accountId>`, `before-quit` cleanup, native `Chrome Login` + `Resume Ghost` live session-cookie handoff) and wired silent Playground routing in `BridgeRunner`.
  - Added `ghost:*` IPC channels, Ghost status pills in `ProvidersDropdown`, and **Chrome Login** / **Resume Ghost** / **Re-sync** header buttons + status banners in `UnifiedChatPane`.
  - *Live smoke test note:* Cookie handoff (`30 synced cookies`), prompt injection, and response capture work end-to-end, but Google AI Studio BotGuard still returns `Permission denied` (`[7]`) under `--headless=new` (`--ozone-platform=headless --use-gl=disabled`).
- **Cross-Deps Impacted:** New `GHOST_*` IPC channels, `GhostTargetStatusDto`, and `ElixirApi` methods in `src/shared/ipc.ts` -> documented in `docs/03-DEPENDENCIES.md`.
- **Verified:** Ubuntu 22 [~] (`typecheck`, `npm test` 61/61 in 598ms, `build` clean; live `--headless=new` BotGuard `[7]` pending) | Win 11 [ ] | Unit Tests/Typecheck [x]
- **Next Step:** Test SwiftShader WebGL in `--headless=new` or pivot Ghost Chrome to non-headless Xvfb / hidden-window Chrome to pass AI Studio BotGuard `[7]`, then move to Milestone 2C.

### 2026-12-28 | Gemini (via webcode) | Section(s): 01, 04, 06, v3 Milestone 2A (Single Unified Chat Window)
- **Files:** `src/renderer/src/components/ProvidersDropdown.tsx`, `src/renderer/src/components/UnifiedChatPane.tsx`, `src/renderer/src/App.tsx`, `src/renderer/src/hooks/useApiAgentChat.ts`, `src/renderer/src/hooks/useBridgeTabs.ts`, `src/shared/ipc.ts`, `src/main/tabs/bridge-runner.ts`, `src/core/api-agent.ts`, `src/main/ipc/providers.ts`, `docs/06-V3-UNIFIED-CHAT-ROADMAP.md`, `docs/01-STATUS.md`, `docs/CHANGELOG-AI.md`
- **Summary:**
  - Added grouped `ProvidersDropdown.tsx` (`Web-AI`, `Playgrounds`, `API Providers` w/ `+ Add` | `Manage` actions and `ChatEngineTarget` union) and `UnifiedChatPane.tsx` using semantic theme tokens across all 4 themes.
  - Replaced default multi-site webview center pane in `App.tsx` with `UnifiedChatPane` + optional **Open Login / Live View** drawer wrapping `WebTabStrip` + `WebTabsViewport` (`F12` DevTools), preserving `showingOverlay` for default state, dropdowns, attach popover, modals, diffs, and editor.
  - Added optional `attachmentPaths` (TXT/PNG/JPEG/WebP/GIF/PDF/MD/JSON <= 20 MB via `DataTransfer` on web/playground, text inlining + binary note on API) and `responseText` on `BridgeCaptureResultDto` so captured replies render directly in the unified thread with clickable Staged Edit badges.
- **Cross-Deps Impacted:** Optional DTO additions on `BridgeSendInputDto`, `BridgeCaptureResultDto`, and `ApiAgentRunInputDto` (no new IPC channels needed).
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 53/53 in 579ms, `build` clean) | Win 11 [ ] | Unit Tests/Typecheck [x]
- **Next Step:** Execute `docs/06-V3-UNIFIED-CHAT-ROADMAP.md` **Milestone 2B — Scenario A: Ghost Headless Chrome + Cookie Sync**.

### 2026-12-28 | Gemini (via webcode) | Section(s): 01, 04, v3 (Milestone 1: Theme System & VS Code-Style Menu Bar)
- **Files:** `src/renderer/src/themes.ts`, `src/renderer/src/index.css`, `src/renderer/src/main.tsx`, `src/renderer/src/components/{MenuBar,AboutModal,monaco-setup,MonacoCodeEditor,MonacoDiffPane,FilePreviewPane}.tsx`/`.ts`, `src/renderer/src/App.tsx`, `src/shared/ipc.ts`, `src/preload/index.ts`, `src/main/tabs/tab-manager.ts`, `src/main/ipc/tabs.ts`, `docs/*`
- **Summary:**
  - Added 4 persistent themes (`Midnight Cobalt`, `Obsidian` tuned to Antigravity `#060607` deep neutral black w/ zero purple, `Void OLED` `#000000` w/ zero purple, `Arctic Frost`) with semantic CSS variables via `[data-theme]` in `index.css`, zero-flash initial load in `main.tsx`, and light/monochrome compatibility rules across panes/modals/badges.
  - Registered all 4 Monaco themes in `monaco-setup.ts` and live-synced `MonacoCodeEditor`, `MonacoDiffPane`, and Electron `WebContentsView` background color (`tabs:set-background`).
  - Added VS Code–style `MenuBar.tsx` (`File | Edit | View (Theme ▸)` w/ 180ms hover-exit delay `| Terminal | Help (About)`), `tabs:toggle-devtools` (`F12`), and `AboutModal.tsx`, with `menuOpen` and `aboutModalOpen` gated inside `showingOverlay`.
- **Cross-Deps Impacted:** `04-web-tab-bridge` (`tabs:toggle-devtools`, `tabs:set-background` IPC).
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 53/53 in ~660ms, `build` clean) | Win 11 [ ] | Unit Tests/Typecheck [x]
- **Next Step:** Execute `docs/06-V3-UNIFIED-CHAT-ROADMAP.md` **Milestone 2A — Single Unified Chat Window**.

### 2026-12-26 | Gemini (via webcode) | Section(s): 01, 04, 06, v2 (v2.4 Modular Hooks, Editable Monaco Editor & Adapter Expansion)
- **Files:** `src/renderer/src/hooks/{useWorkspaceStaging,useBridgeTabs,useApiAgentChat,useTerminalAndApproval}.ts`, `src/renderer/src/App.tsx`, `src/renderer/src/components/{FilePreviewPane,MonacoCodeEditor}.tsx`, `src/renderer/src/index.css`, `adapters/{ai-studio,chatgpt,claude,deepseek,gemini,glm,qwen}.json`, `src/core/api-router.ts`, `tests/{web-tab-core,api-router}.test.ts`, `docs/*`
- **Summary:**
  - Extracted `App.tsx` (~1,400L -> ~490L) into 4 cohesive custom hooks (`useWorkspaceStaging`, `useBridgeTabs`, `useApiAgentChat`, `useTerminalAndApproval`) without altering behavior or breaking `showingOverlay` native view hiding.
  - Upgraded `FilePreviewPane.tsx` to lazy-load an offline editable Monaco editor (`MonacoCodeEditor.tsx`, sharing the lazy `monaco-setup` chunk with `MonacoDiffPane.tsx`), preserving right-click "Add Selection to AI Context" (1-based line ranges incl. column-1 triple-click trim), context-line highlight decorations, read-only lock on sensitive files, dirty state, `Revert`, `Stage Edit` (`Ctrl+S`), and `Save + Checkpoint` (always passing through `StagingQueue` + `CheckpointStore`).
  - Added `adapters/{chatgpt,gemini,deepseek}.json` and tuned `maxInputChars` across all 7 starter adapters (`ai-studio` 32k, `gemini` 28k, `chatgpt`/`deepseek`/`glm`/`qwen` 24k, `claude` 18k); added unit-tested `ApiRouter.suggestHealedSelector()` & `parseHealedSelectorJson()` for safe CSS selector self-healing.
- **Cross-Deps Impacted:** `06-api-router` (`suggestHealedSelector`, `parseHealedSelectorJson`); no IPC channels or storage schemas changed.
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 53/53 in ~604ms, `build` clean) | Win 11 [ ] | Unit Tests/Typecheck [x]
- **Next Step:** Live GUI verification of v2.2–v2.4, then Self-Hosting Milestone (open `elixir-forge` inside ElixirForge).

### 2026-12-26 | Gemini (via webcode) | Section(s): 01, 04, 06, v2 (v2.3 External MCP Client + Skills Loader)
- **Files:** `src/core/mcp-client.ts`, `src/core/skills-loader.ts`, `src/main/ipc/mcp.ts`, `src/main/tool-runtime.ts`, `src/main/index.ts`, `src/main/tabs/bridge-runner.ts`, `src/core/api-agent.ts`, `src/main/ipc/providers.ts`, `src/shared/ipc.ts`, `src/preload/index.ts`, `src/renderer/src/components/McpModal.tsx`, `src/renderer/src/App.tsx`, `tests/mcp-skills.test.ts`, `docs/*`
- **Summary:**
  - Built zero-dep `McpClientManager` supporting `stdio` (newline-delimited JSON-RPC 2.0) and `http`/`sse` (Node 22 `fetch()` + `text/event-stream` parsing + `mcp-session-id`), strict config validation (blocking reserved `filesystem`/`command`/`internal`), `<serverId>:<toolName>` registration into `ToolRegistry`, and per-server approval gating for non-read-only MCP tools.
  - Built `src/main/ipc/mcp.ts` persisting secrets in Electron `userData/mcp.json` (`mode: 0o600`, atomic temp-file rename), plus `McpModal.tsx` (MCP Servers + Skills tabs) wired into `App.tsx` header and `showingOverlay`.
  - Built `src/core/skills-loader.ts` scanning `.agents/skills/*/SKILL.md` and `.codex/skills/*/SKILL.md` plus read-only built-in virtual skills under `.elixir-forge/builtin-skills/`, wired into `init-prompt.ts` and `read_file` across `BridgeRunner` and `ApiAgent`.
  - Added `tests/mcp-skills.test.ts` testing frontmatter parsing, workspace override, built-in traversal rejection, real stdio JSON-RPC mock server, HTTP+SSE mock server, and `ToolRegistry` sync/disable (52/52 tests pass across 28 suites).
- **Cross-Deps Impacted:** `v2.3-mcp-skills` feeds `<serverId>:<toolName>` and Skills into `ToolRegistry`, `BridgeRunner`, and `ApiAgent`; `TOOLS_APPROVE_EXECUTE` now accepts `toolArgs` for approved non-read-only MCP calls.
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 52/52 in ~688ms, `build` clean) | Win 11 [ ] | Unit Tests/Typecheck [x]
- **Next Step:** Build v2.4 (modular state hooks out of `App.tsx`, editable lazy-loaded Monaco code editor in `FilePreviewPane.tsx`, and `chatgpt.json` / `gemini.json` / `deepseek.json` adapters).

### 2026-12-26 | Gemini (via webcode) | Section(s): 04, 06, 07, v2 (v2.2 Persistent Terminal Sessions + Attachment Overflow)
- **Files:** `src/core/terminal-sessions.ts`, `src/main/terminal/sessions.ts`, `src/main/tool-runtime.ts`, `src/main/index.ts`, `src/core/api-agent.ts`, `src/main/ipc/providers.ts`, `src/core/adapter-loader.ts`, `src/core/dom-scripts.ts`, `src/main/tabs/bridge-runner.ts`, `src/shared/ipc.ts`, `src/preload/index.ts`, `src/renderer/src/App.tsx`, `tests/terminal-sessions.test.ts`, `tests/dom-scripts.test.ts`, `docs/*`
- **Summary:**
  - Built `TerminalSessionManager` & `LineRingBuffer` (2,000-line circular buffer, persistent stdin/stdout/stderr pipes, cross-OS shell profile resolution, Folder Jail, CommandGuard) supporting `run_in_terminal` (`{ session_id }`) and `terminal_session` (`list`/`read`/`stop` SIGINT keeping session open/`close`), wired across `ToolRegistry`, `BridgeRunner`, `ApiAgent`, `CommandApprovalModal`, and app/workspace cleanup.
  - Built `buildAttachFileScript()` & `resolveAttachmentType()` in `src/core/dom-scripts.ts` (`DataTransfer` paste/drop + `<input type="file">` fallback + DOM confirmation) and `attachFileToTarget()` in `BridgeRunner` (jailed TXT/PNG/JPEG/WebP/GIF/PDF <= 20 MB).
  - Added automatic `.txt` overflow attachment fallback (`overflow-init.txt` / `overflow-result.txt` in `.elixir-forge/cache/`) in `BridgeRunner.sendPrompt()` when prompts exceed `adapter.maxInputChars` (default 25,000 chars).
  - Added `tests/terminal-sessions.test.ts` and `DataTransfer` attachment tests in `tests/dom-scripts.test.ts` (47/47 tests pass across 26 suites).
- **Cross-Deps Impacted:** `07-terminal-safety` (`TerminalSessionManager`), `04-web-tab-bridge` (`SiteAdapter.maxInputChars`, `buildAttachFileScript`, `BridgeRunner`), `v2.1-tool-engine` (`run_in_terminal`, `terminal_session`, `attach_file`, `TOOLS_APPROVE_EXECUTE` `callName`).
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 47/47 in ~600ms, `build` clean) | Win 11 [ ] | Unit Tests/Typecheck [x]
- **Next Step:** Build v2.3 — External MCP Client (`src/core/mcp-client.ts` + `userData/mcp.json` UI) and Skills Loader (`src/core/skills-loader.ts`).

### 2026-12-26 | Gemini (via webcode) | Section(s): 04, 06, v2 (v2.1 Unified Tool Engine Wiring Complete)
- **Files:** `src/main/tool-runtime.ts`, `src/main/ipc/terminal.ts`, `src/main/index.ts`, `src/main/tabs/bridge-runner.ts`, `src/core/api-agent.ts`, `src/main/ipc/providers.ts`, `src/shared/ipc.ts`, `src/renderer/src/App.tsx`, `src/renderer/src/components/StagingPane.tsx`, `tests/api-agent.test.ts`, `docs/*`
- **Summary:**
  - Registered `TOOLS_GET_EDIT_MODE`, `TOOLS_SET_EDIT_MODE`, and `TOOLS_APPROVE_EXECUTE` IPC channels with single-use approval token verification and safe command execution.
  - Replaced legacy `elixir-*` block handling in `BridgeRunner` with `ToolRegistry` + `parseMcpToolCalls` + `buildInitPrompt` + `formatMcpResults`, returning structured `mcp_action` JSON results and queuing AI commands needing user approval.
  - Converted `ApiAgent` to autonomous `mcp_action` JSON tool execution via `ToolRegistry` with dual execution modes (`stage` vs `auto-apply-checkpoint`), guarded command execution, and updated `tests/api-agent.test.ts` (42/42 tests pass across 23 suites).
  - Added UI toggle in `StagingPane` for "Review Diff" vs "Auto-Apply (Checkpoint)" and wired `CommandApprovalModal` to approve & execute AI tool commands with immediate follow-up results.
- **Cross-Deps Impacted:** `04-web-tab-bridge` and `06-api-router` now consume `v2.1-tool-engine` (`ToolRegistry`); `01-shell-ui` (`StagingPane`, `CommandApprovalModal`) controls edit mode and approval.
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 42/42 in 201ms, `build` clean) | Win 11 [ ] | Unit Tests/Typecheck [x]
- **Next Step:** Build v2.2 (persistent terminal sessions + DataTransfer attachment overflow in `dom-scripts.ts`).

### 2026-12-26 | Gemini (via webcode) | Section(s): 04, 07, v2 (Webcode Parity v2.1 — Unified ToolRegistry & mcp_action JSON Engine)
- **Files:** `src/core/tool-protocol.ts`, `src/core/unified-diff.ts`, `src/core/tool-registry.ts`, `src/core/init-prompt.ts`, `src/main/tool-runtime.ts`, `src/core/dom-scripts.ts`, `src/shared/ipc.ts`, `src/preload/index.ts`, `src/main/ipc/staging.ts`, `tests/tool-engine.test.ts`, `docs/*`
- **Summary:**
  - Built webcode-grade `mcp_action` JSON protocol parser (`parseMcpToolCalls`) scanning balanced JSON objects & fenced code blocks, validating strict 4-field envelopes (`call`/`result`), rejecting raw JSON arrays, and formatting results.
  - Built `unified-diff.ts` (exact replacements with `replaceAll`, unified diff @@ hunks, and `dryRun` diff preview) and `init-prompt.ts` generating dynamic init payloads (rules, git metadata, depth-2 tree, available tools, skills, edit safety notes).
  - Built unified `ToolRegistry` with all built-in tools (`read_file` with head/tail/line ranges/line numbers/virtual skills, `write_file`, `edit_file`, `search_files`, `search_code`, `execute_command`, `attach_file`, `run_in_terminal`, `terminal_session`), Folder Jail enforcement, and dual execution modes (`stage` vs `auto-apply-checkpoint`).
  - Added `tests/tool-engine.test.ts` (41/41 total tests pass across 23 suites).
- **Cross-Deps Impacted:** `tool-protocol.ts`, `tool-registry.ts`, `init-prompt.ts` ready to replace fragile `elixir-*` tags across `BridgeRunner` and `ApiAgent`.
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 41/41 in 167ms, `build` passed) | Win 11 [ ] | Unit Tests/Typecheck [x]
- **Next Step:** Connect `BridgeRunner` and `ApiAgent` to `ToolRegistry` (v2.1 wiring), then build v2.2 (persistent terminal sessions + DataTransfer attachment overflow).

### 2026-12-25 | Gemini (via webcode) | Section(s): 08 (Packaging & Cross-OS CI — Draft 1 Complete)
- **Files:** `electron-builder.yml`, `.github/workflows/build.yml`, `docs/01-STATUS.md`, `docs/sections/08-packaging-ci.md`, `docs/CHANGELOG-AI.md`
- **Summary:**
  - Added `electron-builder.yml` targeting Linux (`.AppImage`, `.deb`) and Windows (`nsis`, `portable` x64), bundling `adapters/*.json` into `process.resourcesPath/adapters` to match `TabManager.getBuiltInAdaptersDir()`.
  - Added `.github/workflows/build.yml` CI matrix (`ubuntu-22.04` & `windows-latest`, Node 22) running `npm ci`, `npm run typecheck`, `npm test`, and `npm run build`, plus tagged `v*` release packaging & artifact uploads.
- **Cross-Deps Impacted:** `08-packaging-ci` (`adapters/*.json` extraResources) matches `04-web-tab-bridge` (`tab-manager.ts`).
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 37/37, `build` passed earlier; config-only change) | Win 11 [ ] (pending first GitHub Actions run) | Unit Tests/Typecheck [x]
- **Next Step:** Commit Section 08, push `main` to GitHub to run the cross-OS CI matrix, and begin Draft 1 end-to-end polish passes (Qwen/GLM tuning, `npm audit`, Monaco worker trimming, optional jailed auto-accept).

### 2026-12-25 | Gemini (via webcode) | Section(s): 07 (Terminal Drawer & CommandGuard Safety Guard)
- **Files:** `src/core/command-guard.ts`, `src/main/ipc/terminal.ts`, `src/main/index.ts`, `src/shared/ipc.ts`, `src/preload/index.ts`, `src/renderer/src/components/TerminalPane.tsx`, `src/renderer/src/components/CommandApprovalModal.tsx`, `src/renderer/src/App.tsx`, `tests/command-guard.test.ts`, `docs/*`
- **Summary:**
  - Built zero-native-dep `CommandGuard` (`evaluateCommandRisk()` across POSIX & PowerShell patterns, `detectDefaultShell()`, single-use `ApprovalTokenStore` bound to `(command, cwd)`, and `truncateCommandOutput()`).
  - Wired jailed `terminal:*` IPC handlers (`src/main/ipc/terminal.ts`) enforcing hard blocks on catastrophic commands and single-use approval tokens for `caution` / `fromAi` commands.
  - Replaced placeholder terminal drawer with `TerminalPane` (quick `git status`/`diff`/`log`/`npm test` buttons, command history, output copy/clear, abort) and `CommandApprovalModal`.
- **Cross-Deps Impacted:** `07-terminal-safety` (`evaluateCommandRisk`, `ApprovalTokenStore`, `terminal:*` IPC) -> `01-shell-ui` (`TerminalPane`, `CommandApprovalModal`).
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 37/37 in 516ms, `build` passed) | Win 11 [ ] | GUI smoke test [ ] (user to test `npm run dev`)
- **Next Step:** Smoke test Terminal + `CommandGuard` in `npm run dev` (restart required for `terminal:*` IPC), commit Section 07, then build Section `08-packaging-ci` (`electron-builder` + CI matrix) to finish Draft 1.

### 2026-12-24 | Gemini (via webcode) | Section(s): 06 (Phase 4 Chunk 4.2 Streaming API Fallback Agent + ApiChatPane)
- **Files:** `src/core/api-router.ts`, `src/core/api-agent.ts`, `src/shared/ipc.ts`, `src/main/ipc/providers.ts`, `src/preload/index.ts`, `src/renderer/src/components/ApiChatPane.tsx`, `src/renderer/src/components/WebTabsPane.tsx`, `src/renderer/src/components/HandoffModal.tsx`, `src/renderer/src/App.tsx`, `tests/api-agent.test.ts`, `docs/*`
- **Summary:**
  - Added `completeStream()` (SSE `text/event-stream` + non-SSE fallback + `AbortSignal`) to `ApiRouter` and pure-TS `runApiAgentTurn()` (`src/core/api-agent.ts`) executing up to 4 autonomous `read`/`search` -> `StagingQueue` steps while logging to `MemoryStore`.
  - Wired `providers:run-agent`, `providers:abort-agent`, and `providers:agent-event` IPC + `ApiChatPane` (`API Chat` tab pill in `WebTabStrip` + selectable `API Chat` target in `HandoffModal`).
  - Added `tests/api-agent.test.ts` verifying SSE delta streaming, step-1 file read, step-2 patch staging into `StagingQueue`, and `MemoryStore` event logging.
- **Cross-Deps Impacted:** `06-api-router` (`completeStream`, `runApiAgentTurn`, `providers:run-agent`/`agent-event`) -> `01-shell-ui` (`ApiChatPane`, `WebTabStrip`) & `05-memory-handoff` (`HandoffModal`).
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 31/31 in 251ms, `build` passed) | Win 11 [ ] | GUI smoke test [ ] (user to test `npm run dev`)
- **Next Step:** Smoke test `API Chat` + Handoff -> API Chat in `npm run dev` (restart required for new IPC), commit Chunk 4.2, then build Section `07-terminal-safety` (`CommandGuard` + terminal drawer + git approval flow) and `08-packaging-ci`.

### 2026-12-24 | Gemini (via webcode) | Section(s): 05, 06 (Phase 4 Chunk 4.1 Free API Router + OmniRoute + Brief Compression)
- **Files:** `src/core/api-router.ts`, `src/main/ipc/providers.ts`, `src/shared/ipc.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/src/components/ProvidersModal.tsx`, `src/renderer/src/components/HandoffModal.tsx`, `src/renderer/src/App.tsx`, `tests/api-router.test.ts`, `docs/*`
- **Summary:**
  - Built pure-TS `ApiRouter` with OpenAI-compatible presets (`OmniRoute` at `http://127.0.0.1:20128/v1`, Gemini, OpenRouter `openrouter/free`, Groq, GLM, Custom), ordered fallback chain (`429`/quota/timeout/`5xx` -> next provider), `listModels()`, `err.cause` unwrapping, per-provider usage counters, and `compressHandoffBrief()`/`compressErrorLog()` helpers.
  - Persisted provider configs in Electron `userData/providers.json` with `safeStorage` key encryption (never inside workspace `.elixir-forge/`), and wired `providers:*` IPC + `ProvidersModal` (`API Router` header button + `Fetch Models`).
  - Completed the remaining Section 05 hooks in `HandoffModal` (`Tighten (API)` brief compressor + `API Fallback` quick-launch badge).
- **Cross-Deps Impacted:** `06-api-router` (`ApiRouter`, `PROVIDER_PRESETS`, `providers:*` IPC) -> `05-memory-handoff` (`HandoffModal`) & `01-shell-ui` (`ProvidersModal`).
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 30/30, `build` passed; live OpenRouter GUI test OK) | Win 11 [ ] | Unit Tests/Typecheck [x]
- **Next Step:** Build Phase 4 Chunk 4.2 (`src/core/api-agent.ts` + in-app API Fallback Chat pane wired to Staging Diff & Shared Memory).

### 2026-12-23 | Gemini (via webcode) | Section(s): 05 (Phase 3 Chunk 3.1 Shared Memory & Handoff Engine)
- **Files:** `src/core/memory-store.ts`, `src/core/handoff-brief.ts`, `src/shared/ipc.ts`, `src/main/ipc/memory.ts`, `src/main/ipc/staging.ts`, `src/main/tabs/bridge-runner.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/src/components/SharedMemoryPanel.tsx`, `src/renderer/src/components/HandoffModal.tsx`, `src/renderer/src/components/BridgeComposer.tsx`, `src/renderer/src/components/WorkspacePane.tsx`, `src/renderer/src/App.tsx`, `tests/memory-handoff.test.ts`, `docs/*`
- **Summary:**
  - Implemented `JsonFileMemoryStore` (`.elixir-forge/memory/state.json` + append-only `events.jsonl` per ADR-003) and token-budgeted `buildHandoffBrief()` (< 750 tokens default with priority trimming that preserves Goal, Next Step, and Active Error).
  - Wired `memory:*` & `handoff:build-brief` IPC plus automatic memory logging across Staging (`accept`/`reject`/`rollback`) and Bridge (`read`/`search`/`stage`/`limit_hit`).
  - Added collapsible `SharedMemoryPanel` (Goal, Next Step, Active Error, Checklist, Decisions, Log), `HandoffModal` (editable brief preview, token meter, Copy Brief, one-click Switch & Inject), Top Header `Handoff` button, and rate-limit banner `Switch & Handoff ->` shortcut.
- **Cross-Deps Impacted:** `05-memory-handoff` (`MemoryStore`, `TaskState`, `buildHandoffBrief`, `memory:*`/`handoff:build-brief` IPC) wired into `03-staging-diff` & `04-web-tab-bridge`.
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 24/24 in 120ms, `build` passed) | Win 11 [ ] | GUI smoke test [ ] (user to test `npm run dev`)
- **Next Step:** Smoke test Shared Memory + Handoff in `npm run dev` (restart required for new main-process IPC), commit Chunk 3.1, then start Phase 4 Chunk 4.1 (`06-api-router`).

### 2026-12-23 | Gemini (via webcode) | Section(s): 04 (Phase 2 Wrap-Up: AI Studio CDP + Auto-Capture/Reply)
- **Files:** `adapters/ai-studio.json`, `adapters/qwen.json`, `adapters/glm.json`, `src/core/dom-scripts.ts`, `src/shared/ipc.ts`, `src/preload/index.ts`, `src/main/ipc/tabs.ts`, `src/main/tabs/bridge-runner.ts`, `src/renderer/src/components/CdpAttachModal.tsx`, `src/renderer/src/components/BridgeComposer.tsx`, `src/renderer/src/App.tsx`, `tests/dom-scripts.test.ts`, `docs/*`
- **Summary:**
  - Fixed Google AI Studio CDP flow: pointed `adapters/ai-studio.json` (and CDP defaults) to `/prompts/new_chat`, added deep open-`shadowRoot` + broader input fallbacks + `shouldAutoNavigateToAdapterUrl()` auto-redirect from `/`, `/welcome`, `/apps`, and fixed `sendButton` to use exact `Run`/`Submit`/`Send` selectors so `Run settings` is never clicked.
  - Added safe `statusOnly` polling + `responseDigest` + `Auto-Send` / `Auto-Capture` / `Auto-Reply` (max 3 hops) loop with `Watching... [Stop]` banner, sibling-header `elixir-read` reconstruction, and Qwen/GLM priority selector stubs.
  - Added DOM-mock regression test in `tests/dom-scripts.test.ts` (22/22 pass). Deferred remaining cross-site tuning & optional jailed auto-accept to post-Draft-1 polish pass.
- **Cross-Deps Impacted:** `04-web-tab-bridge` (`BridgeCaptureOptionsDto`, `responseDigest`, `dom-scripts.ts`, `adapters/*.json`) -> `05-memory-handoff` ready.
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 22/22, `build` passed; live Claude + AI Studio CDP verified) | Win 11 [ ] | Unit Tests/Typecheck [x]
- **Next Step:** Begin Phase 3 Chunk 3.1 (`05-memory-handoff`: `src/core/memory-store.ts`, `src/core/handoff-brief.ts`, `tests/memory-handoff.test.ts`, and Shared Memory / Handoff UI).

### 2026-12-22 | Gemini (via webcode) | Section(s): 02, 04 (Chunk 2.3 Prompt/Capture Bridge + Real Chrome CDP)
- **Files:** `adapters/claude.json`, `src/core/workspace-jail.ts`, `src/core/block-parser.ts`, `src/core/dom-scripts.ts`, `src/shared/ipc.ts`, `src/main/ipc/workspace.ts`, `src/main/ipc/staging.ts`, `src/main/ipc/tabs.ts`, `src/main/tabs/tab-manager.ts`, `src/main/tabs/cdp-bridge.ts`, `src/main/tabs/bridge-runner.ts`, `src/preload/index.ts`, `src/renderer/src/components/BridgeComposer.tsx`, `src/renderer/src/components/CdpAttachModal.tsx`, `src/renderer/src/components/FilePreviewPane.tsx`, `src/renderer/src/components/WorkspacePane.tsx`, `src/renderer/src/components/WebTabsPane.tsx`, `src/renderer/src/App.tsx`, `tests/dom-scripts.test.ts`, `tests/workspace-jail.test.ts`, `docs/*`
- **Summary:**
  - Added `searchInWorkspace()` inside `workspace-jail.ts` and body-header metadata parsing (`path:`/`kind:`/`summary:`) in `block-parser.ts` so web markdown renderers stripping fence attributes never lose edit targets.
  - Built serialized TypeScript browser scripts (`dom-scripts.ts`) to inject prompts into `<textarea>`/`contenteditable` and reconstruct fenced `elixir-*` blocks from rendered `<pre><code>` DOM nodes.
  - Built zero-dep `cdp-bridge.ts` (Node 22 native `fetch` + `WebSocket`) + `CdpAttachModal` to launch/attach real Google Chrome on port `9222` (solves Google's AI Studio embedded sign-in block).
  - Wired `BridgeRunner` + `BridgeComposer` (Send/Inject with checked files & block rules, Capture & Stage into Monaco Diff, Send Follow-Up for `read`/`search`, Paste Clipboard fallback, rate-limit alert banner).
  - Replaced manual from–to line inputs with VS Code-style right-click selection context menu (`FilePreviewPane.tsx`), removable multi-slice chips in `WorkspacePane.tsx`, range merging + `Workspace root:` header in `workspace.ts`/`bridge-runner.ts`.
  - Fixed prompt-example capture leak: `findLastByPriority()` in `dom-scripts.ts`, updated `adapters/claude.json` `responseContainer`, and `isInstructionExampleCommand()` guard in `bridge-runner.ts`.
- **Cross-Deps Impacted:** `02-workspace-jail` (`searchInWorkspace`, `sliceContentByLineRanges`), `03-staging-diff` (`getSharedStagingQueue`), `04-web-tab-bridge` (`cdp:*`, `bridge:*` IPC, `adapters/claude.json`).
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 21/21, `build` passed) | Win 11 [ ] | GUI smoke test [~] (Claude flow tested; known Chunk 2.3 bugs tracked for follow-up)
- **Next Step:** Fix remaining Chunk 2.3 bugs and release patches before starting Phase 3 Chunk 3.1 (`05-memory-handoff`).

### 2026-12-22 | Gemini (via webcode) | Section(s): 04 (Chunk 2.2 Live Multi-Account WebContentsView Tabs)
- **Files:** `src/shared/ipc.ts`, `src/main/tabs/tab-manager.ts`, `src/main/ipc/tabs.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/src/components/WebTabsPane.tsx`, `src/renderer/src/components/NewTabModal.tsx`, `src/renderer/src/App.tsx`, `docs/*`
- **Summary:**
  - Built `TabManager` using Electron `WebContentsView` with isolated `persist:elixir-<tabId>` cookie partitions (multi-account support), stripped `Electron/` UA token, OAuth login popups inside the same partition, and `userData/tabs.json` persistence.
  - Tabs start hibernated (0 MB RAM) and wake on demand; manual **Sleep** button destroys view while preserving login cookies; `NewTabModal` adds extra accounts or custom web-AI URLs (`userData/adapters/`).
  - `ResizeObserver` snaps `WebContentsView` pixel-perfect inside `WebTabsViewport` and automatically hides the native view whenever Monaco Diff, File Preview, or Modals open.
- **Cross-Deps Impacted:** `src/shared/ipc.ts` (`adapters:*`, `tabs:*`, `onTabsStateChanged`), `04-web-tab-bridge` -> ready for Chunk 2.3 prompt/extract loop.
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 17/17, `build` passed) | Win 11 [ ] | GUI smoke test [ ] (user to test `npm run dev`)
- **Next Step:** Smoke test live tabs + hibernation + overlay hiding in `npm run dev`, commit Chunk 2.2, then build Chunk 2.3 (Send Context -> Extract & Parse -> Stage Diff + Chrome CDP attach).

### 2026-12-22 | Gemini (via webcode) | Section(s): 04 (Chunk 2.1 Adapter Loader & Block Parser)
- **Files:** `src/core/adapter-loader.ts`, `src/core/block-parser.ts`, `tests/web-tab-core.test.ts`, `docs/*`
- **Summary:**
  - Implemented `adapter-loader.ts` (strict schema validation, http/https check, multi-dir override loading, `_template` skip, custom adapter saving, case-insensitive `detectRateLimitSignal`).
  - Implemented `block-parser.ts` supporting `elixir-read`, `elixir-search`, `elixir-write` (create/modify/delete), and `elixir-patch` (multi-hunk `SEARCH/REPLACE` with whole-line boundary exact matching + trimmed-EOL fallback), nested backtick fences, and compact prompt instructions.
  - Added 7 new unit tests in `tests/web-tab-core.test.ts` validating all repo `adapters/*.json` files and parser edge cases.
- **Cross-Deps Impacted:** `04-web-tab-bridge` contracts finalized for Chunk 2.2 (`tab-manager`) and `03-staging-diff` integration.
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 17/17 in 88ms, `build` passed) | Win 11 [ ] | GUI [N/A — core chunk]
- **Next Step:** Commit Chunk 2.1, then build Chunk 2.2 (real `WebContentsView` multi-account browser tabs in the center pane).

### 2026-12-22 | Gemini (via webcode) | Section(s): 01, 03 (Chunk 1.3b Lazy Monaco DiffEditor)
- **Files:** `package.json`, `package-lock.json`, `src/renderer/index.html`, `src/renderer/src/vite-env.d.ts`, `src/renderer/src/components/monaco-setup.ts`, `src/renderer/src/components/MonacoDiffPane.tsx`, `src/renderer/src/App.tsx`, `docs/*`
- **Summary:**
  - Installed `monaco-editor` `0.58.0` locally (zero CDN, offline-safe). Fixed worker import path for Monaco 0.58 exports map (`monaco-editor/editor/editor.worker?worker`).
  - Updated renderer CSP (`font-src 'self' data:; worker-src 'self' blob:`) with zero `unsafe-eval` or external hosts.
  - Built `MonacoDiffPane` with custom `elixir-dark` theme, language detection, Side-by-Side / Inline toggle, conflict banner, Accept/Reject toolbar, and proper model/editor disposal.
  - Lazy-loaded `MonacoDiffPane` via `React.lazy()` + `Suspense` so startup bundle remains lean (698 kB `index-*.js`).
  - Disabled `useInlineViewWhenSpaceIsLimited` so Side-by-Side diff stays active on non-fullscreen/medium windows (Monaco defaults to inline below 900px container width).
- **Cross-Deps Impacted:** None (same props contract as `SimpleDiffView`).
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 10/10, `build` passed; GUI screenshot verified) | Win 11 [ ]
- **Next Step:** Visually verify Monaco DiffEditor (side-by-side & inline toggle), commit Chunk 1.3b, then start Phase 2 Chunk 2.1 (`04-web-tab-bridge` adapter loader + block parser).

### 2026-12-22 | Gemini (via webcode) | Section(s): 03 (Chunk 1.3a Staging Diff & Checkpoints)
- **Files:** `src/core/checkpoints.ts`, `src/core/staging-queue.ts`, `src/shared/ipc.ts`, `src/main/ipc/staging.ts`, `src/main/ipc/workspace.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/src/components/StagingPane.tsx`, `src/renderer/src/components/SimpleDiffView.tsx`, `src/renderer/src/App.tsx`, `tests/staging-diff.test.ts`, `docs/*`
- **Summary:**
  - Added binary-safe atomic `CheckpointStore` (`.elixir-forge/checkpoints/`) with manifest listing and exact-byte rollback (removes newly created files on restore).
  - Added `StagingQueue` enforcing Folder Jail, deduplicating by `relPath`, preserving `LF`/`CRLF`, running all-or-nothing SHA-256 disk-conflict checks, and auto-creating a checkpoint before applying accepted edits.
  - Wired `staging:*` and `checkpoint:*` IPC (plus clearing pending queue on workspace switch) and built `StagingPane` (accept/reject single or batch, rollback history, `Test` stage button) + `SimpleDiffView`.
  - Added `tests/staging-diff.test.ts` covering create/modify/delete, CRLF, jail escape, conflict blocking, partial-apply refusal, and rollback.
- **Cross-Deps Impacted:** `src/shared/ipc.ts` (`ElixirApi` expanded), `02-workspace-jail` (`onWorkspaceChanged` hook), `03-staging-diff` contracts.
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 10/10 in 75ms, `build` passed) | Win 11 [ ] | GUI smoke test [ ] (user to test `npm run dev`)
- **Next Step:** Smoke test Stage -> Diff -> Accept -> Rollback, commit Chunk 1.3a, then build Chunk 1.3b (lazy-loaded local `monaco-editor` DiffEditor).

### 2026-12-22 | Gemini (via webcode) | Section(s): 02 (Chunk 1.2 Workspace & Folder Jail)
- **Files:** `src/core/eol.ts`, `src/core/workspace-jail.ts`, `src/shared/ipc.ts`, `src/main/ipc/workspace.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/src/components/WorkspacePane.tsx`, `src/renderer/src/App.tsx`, `tsconfig.test.json`, `tests/workspace-jail.test.ts`, `package.json`, `docs/*`
- **Summary:**
  - Added pure-TS `eol.ts` (`LF`/`CRLF` detection, normalization, apply) and `workspace-jail.ts` (POSIX path normalization, `realpath` symlink-escape guard, Win32 case-insensitive root check, ignore/secret filters, tree builder, binary/size-guarded reader).
  - Wired main-process-locked `workspace:*` IPC (`pickFolder`, `listTree`, `readFile`, `buildContext`) via typed `window.elixir` bridge.
  - Built `WorkspacePane` UI (Open Folder, search filter, secret locks, checkboxes, token estimates, Copy Context) and inline file preview with EOL badge.
  - Added zero-dep cross-OS unit test runner (`tsconfig.test.json` + built-in `node:test`) with 8 tests covering jail escapes, symlinks, Win32 casing, filters, tree truncation, and EOL.
- **Cross-Deps Impacted:** `src/shared/ipc.ts` (`ElixirApi` expanded with workspace methods) & `02-workspace-jail` contracts -> ready for `03-staging-diff`.
- **Verified:** Ubuntu 22 [x] (`typecheck`, `npm test` 8/8 in 58ms, `build` passed) | Win 11 [ ] | GUI smoke test [ ] (user to test `npm run dev`)
- **Next Step:** Smoke test Open Folder / file preview / Copy Context in `npm run dev`, commit Chunk 1.2, then build Chunk 1.3 (`03-staging-diff` + Monaco `<DiffEditor />`).

### 2026-12-22 | Gemini (via webcode) | Section(s): 01 (Electron 45 Binary Fix)
- **Files:** `package.json`, `docs/CHANGELOG-AI.md`
- **Summary:** Electron 45 removed its built-in `postinstall` downloader and `electron-vite` reads `node_modules/electron/path.txt` directly, causing `Error: Electron uninstall`. Ran `npx install-electron --no` (downloaded Electron 45.8.2 binary + `path.txt`) and added `postinstall`/`electron:install` scripts for automatic setup on fresh Ubuntu 22 & Win 11 clones.
- **Cross-Deps Impacted:** None.
- **Verified:** Ubuntu 22 [x] (GUI screenshot verified: Electron 45.8.2, `linux/x64`, `IPC Secure` live; harmless VAAPI 1.14 warning) | Win 11 [ ]
- **Next Step:** Commit Chunk 1.1, then implement Chunk 1.2 (`02-workspace-jail`).

### 2026-12-22 | Gemini (via webcode) | Section(s): 01 (Chunk 1.1 Shell)
- **Files:** `package.json`, `package-lock.json`, `electron.vite.config.ts`, `tsconfig*.json`, `src/shared/ipc.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/preload/index.d.ts`, `src/renderer/**`, `docs/01-STATUS.md`, `docs/sections/01-shell-ui.md`
- **Summary:**
  - Scaffolded Electron 45 + `electron-vite` 6 + Vite 7.3 + React 19 + TypeScript 5.9 + Tailwind CSS v4 + Lucide icons.
  - Enforced `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict CSP, and typed `window.elixir.getAppInfo()` IPC.
  - Built sleek 3-pane dark-mode shell with collapsible terminal drawer and live runtime status bar.
- **Cross-Deps Impacted:** Baseline `src/shared/ipc.ts` contract (`IPC_CHANNELS.APP_GET_INFO`, `ElixirApi`).
- **Verified:** Ubuntu 22 [x] (`npm install` 0 vulns, `typecheck`, `build` passed) | Win 11 [ ] | GUI smoke test [ ] (user to run `npm run dev`)
- **Next Step:** Run `npm run dev` to visually check the window on Ubuntu 22, commit Chunk 1.1, then build Chunk 1.2 (`02-workspace-jail`).

### 2026-12-22 | Gemini (via webcode) | Section(s): Phase 0 (License)
- **Files:** `LICENSE`, `README.md`, `docs/01-STATUS.md`, `docs/CHANGELOG-AI.md`
- **Summary:** Selected **MIT** license (`Copyright (c) 2026 SAMTHOM360`) for simplicity, broad contributor trust, and developer-tool ecosystem parity. Cleared license item from status backlog.
- **Cross-Deps Impacted:** None.
- **Verified:** Ubuntu 22 [x] (clean working tree) | Win 11 [ ] | Unit Tests/Typecheck [ ] (no app code yet)
- **Next Step:** Commit `LICENSE`, then scaffold Chunk 1.1 (minimal runnable Electron + React + Vite + TS + Tailwind dark-mode shell).

### 2026-12-22 | Gemini (via webcode) | Section(s): Phase 0 Foundation
- **Files:** `.editorconfig`, `.gitattributes`, `.gitignore`, `README.md`, `AGENTS.md`, `docs/*`, `adapters/*`
- **Summary:**
  - Initialized complete repo documentation, AI-sync handoff protocol, ADRs (001–003), cross-dependency map, and 8 section specs.
  - Added starter editable JSON site adapters (`ai-studio`, `claude`, `qwen`, `glm`, `_template`).
  - Verified local runtime is Node `v22.22.0` on Ubuntu 22.04.
- **Cross-Deps Impacted:** None (baseline contracts established).
- **Verified:** Ubuntu 22 [x] (file layout) | Win 11 [ ] | Unit Tests/Typecheck [ ] (no app code yet)
- **Next Step:** Confirm license (`MIT` vs `GPL-3.0`/`AGPL-3.0`), then scaffold Phase 1 (`package.json`, Electron + React + Vite + TS, `01-shell-ui`, `02-workspace-jail`, `03-staging-diff`).
