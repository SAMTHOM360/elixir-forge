# ElixirForge × ElixirBrain — Super-Intelligence Memory Integration Roadmap

> **Priority #1 Active Integration Track** — Replaces ElixirForge's soft-launched `JsonFileMemoryStore` with a complete, standalone integration of **ElixirBrain** (Canonical Cross-Engine Memory, Bi-Temporal Anti-Contradiction Ledger, SHA-256 + AST Symbol Freshness, WASM AST RepoMap, Cache-Aware Context Compiler, Beads Task DAG, Worktree Swarm, 0-LLM Deterministic Gate & Critic/Arbiter Blackboard).

> **Mandatory AI Execution Rule (Anti-Exhaustion / Zero-Hallucination):**
> Complete **ONLY ONE STEP** (e.g. `Step 1.1`, then stop) per AI session unless explicitly instructed otherwise.
> Before coding any step: read the exact target files + `docs/03-DEPENDENCIES.md`.
> After each step: run `npm run typecheck && npm test && npm run build`, check off the completed boxes below, update **Live Progress Tracker**, `docs/01-STATUS.md`, and `docs/CHANGELOG-AI.md`.

---

## Live Progress Tracker
- **Current Step:** `[ ]` **Step 2.2 — Unified Cross-Engine Canonical Turn Persistence & UI Hydration**
- **Target Branch:** `unified-memory-harness` (in real git-rooted `elixir-forge`)
- **Overall Sequence:**
  - **Phase 1 (Foundation):** `[x] 1.1 Package & WASM` -> `[x] 1.2 BrainManager & Auto-Migration` -> `[x] 1.3 IPC & MemoryStore Bridge`
  - **Phase 2 (Memory & Freshness):** `[x] 2.1 Universal SHA-256 + symbolSha256 Freshness` -> `[ ] 2.2 Unified Cross-Engine Canonical History`
  - **Phase 3 (Intelligence & Compiler):** `[ ] 3.1 ContextCompiler + WASM RepoMap` -> `[ ] 3.2 Vendor Adapters + Handoff v2` -> `[ ] 3.3 Built-in Brain Tools`
  - **Phase 4 (Powerful UI):** `[ ] 4.1 Compact Cognitive Summary Widget` -> `[ ] 4.2 BrainInspectorModal (DAG, Ledger, Freshness, Timeline)`
  - **Phase 5 (Worktree Swarm):** `[ ] 5.1 Swarm Backend & Staging/Checkpoint Merge` -> `[ ] 5.2 SwarmInspectorModal & Worker Dispatch`

---

## Source Location & VS Code Workspace Setup (Read Before Starting)

### Where the Source Code Lives
- In the user's real Git folder (`.../GIT CODES/`), the two repositories sit side-by-side:
  - `.../GIT CODES/elixir-forge` — active Electron + React + TS IDE (branch: `unified-memory-harness`)
  - `.../GIT CODES/elixir-brain` — completed standalone cognitive core (branch: `main`, verified `30/30` tests across `14` suites, commit `92a5292`; keep untouched as clean reference source)

### Recommended VS Code Workspace Setup (Prevents AI Hallucination & Quota Waste)
- **Do NOT open VS Code on the parent `GIT CODES/` folder** — doing so exposes unrelated projects in workspace metadata and wastes AI context.
- **Recommended Flow:**
  1. For **Step 1.1**, copy `.../GIT CODES/elixir-brain/` (excluding `node_modules/`, `dist/`, `.cache/`, `.git/`) directly into `.../GIT CODES/elixir-forge/packages/elixir-brain/`.
  2. From **Step 1.1 onward**, always open VS Code **directly on `.../GIT CODES/elixir-forge/`** (and use VS Code's integrated terminal there).
  3. That keeps every AI (`webcode`, Claude, Gemini, Codex) strictly focused inside `elixir-forge/` with zero cross-repo confusion.

---

## Locked Architectural Decisions

### Decision 1 — Standalone Packaging (`packages/elixir-brain/` + `extraResources` WASM)
- **Choice:** Embed `elixir-brain` directly inside `elixir-forge/packages/elixir-brain/` using npm workspaces (`"workspaces": ["packages/elixir-brain"]` in root `package.json`), rather than referencing `../elixir-brain` or flattening raw ESM files into `src/core/`.
- **Why:**
  - `elixir-forge/.github/workflows/build.yml` checks out and packages **only `elixir-forge`**. Embedding inside `packages/elixir-brain/` guarantees one `npm ci`, one lockfile, and a 100% self-contained single-install desktop app (`.AppImage` / `.deb` / `.exe`).
  - `elixir-brain` uses pure ESM (`"type": "module"`, `NodeNext`, `.js` specifiers, `import.meta.url`), whereas `elixir-forge/tsconfig.test.json` compiles `src/core/` + `tests/` with `"module": "CommonJS"`. Keeping `packages/elixir-brain/` separate preserves all `30/30` Brain unit tests untouched while `electron-vite` (Vite/Rollup) bundles it cleanly into `out/main/index.js`.
  - **Packaged Electron `asar` + WASM:** `electron-builder.yml` must copy `web-tree-sitter.wasm` and `@vscode/tree-sitter-wasm/wasm/*.wasm` into `extraResources` (`resources/wasm/`). `BrainManager` passes `{ runtimeWasmPath, grammarDir }` via `WasmLoaderOptions` (already supported by `packages/elixir-brain/src/ast/wasm-loader.ts`) using `app.isPackaged ? process.resourcesPath : ...`.
  - Keeps ADR-003 intact: **zero native C++ addons** (`web-tree-sitter` is pure WASM).

### Decision 2 — Single Source of Truth (`.elixir-brain/`) & Clean Swap (No Split-Brain)
- **Choice:** `.elixir-brain/` (`events.jsonl`, `ledger.jsonl`, `freshness.json`, `tasks.jsonl`, `worktrees.json`, `swarm-blackboard.jsonl`) becomes the **single active memory store** for every workspace. Retire `.elixir-forge/memory/{state.json,events.jsonl}` as an active write target.
- **One-Time Auto-Migration:** When opening a workspace that has `.elixir-forge/memory/state.json` and no `.elixir-brain/` state yet, `BrainManager` automatically imports `goal`, `nextStep`, `activeError`, `checklist`, `decisions`, `recentFiles`, `touchedFiles`, and `events.jsonl` into `.elixir-brain/` once and writes a migration marker so old projects upgrade seamlessly.
- **Clean Interface Adapter:** Replace `JsonFileMemoryStore` internals in `src/core/memory-store.ts` with a Brain-backed bridge (or upgraded unified memory contract) per ADR-003 so `ToolRegistry`, `ApiAgent`, and IPC never maintain two diverging stores.

### Decision 3 — Powerful Cognitive UI (Zero `WebContentsView` Overlap)
- **Choice:** Keep the workspace clean with an upgraded **Compact Cognitive Summary Widget** in the bottom-left sidebar (`SharedMemoryPanel` -> `BrainMemoryPanel`), paired with a full-power **`BrainInspectorModal`** (Task DAG, Bi-Temporal Facts & Conflict Scanner, Freshness & AST RepoMap, Canonical `seq` Timeline) and **`SwarmInspectorModal`** (0-AI Triage, Isolated Worktrees, 0-LLM Gate, Critic/Arbiter Blackboard).
- **Non-Negotiable Electron Invariant:** Every new modal/drawer **must** be added to `showingOverlay` in `src/renderer/src/App.tsx` so native `WebContentsView` browser panes hide cleanly underneath.
- **Non-Negotiable Edit Safety Invariant:** No AI edit or Swarm worktree merge may bypass `StagingQueue` / `CheckpointStore` rollback protection.

---

## Why Soft-Launched Memory Is Being Replaced (Gap -> Super-Intelligence Map)

| Soft-Launched Memory (`memory-store.ts` / `handoff-brief.ts`) | Upgraded `ElixirBrain` Architecture in ElixirForge |
|---|---|
| `unifiedMessages` & `apiHistory` live only in volatile React state (lost on restart / tab switch) | **`CanonicalEventLog`** persists unified turns across Web-AI, Playgrounds, and API on one monotonic `seq` timeline |
| No handling of vendor reasoning signatures across switches | **Cross-Vendor Isolation (`compileForEngine` + `vendor-adapters.ts`)** preserves compatible `{ vendor, modelFamily }` signatures and strips incompatible `thoughtSignature` / `thinking.signature` tokens |
| Flat 30-item `decisions[]` array with silent contradictions | **`BiTemporalLedger`** (`validFromSeq`, `invalidatedAtSeq`, `supersededBy`, `confidence`, 0-AI `findPotentialConflicts()`) |
| `recentFiles[]` / `touchedFiles[]` are plain strings (stale reads invisible) | **`FileFreshnessIndex`** (`contentSha256` + AST `symbolSha256`) emits `[STALE ON DISK]` alerts on disk drift |
| `buildDepth2Tree()` + flat 750-token brief wastes free-tier tokens & misses prompt caches | **`WasmRepoMapBuilder` + `ContextCompiler`** splits byte-stable `[Immutable Cache Prefix]` (PageRank AST map + frozen contracts) from budgeted `[Volatile Tail]` |
| Flat `checklist[]` with no dependencies or file locks | **`TaskDagStore`** (Beads DAG, cycle guard, `ownedFiles[]` collision lock, `verifyCmd`, `handoverSummary`) |
| Single-tab sequential execution only | **`WorktreeSwarm` + 0-LLM Gate + Critic/Arbiter Blackboard** runs safe parallel `git worktree` workers and validates deterministically before staging/merging |

---

## Target System Architecture Inside `elixir-forge`

```text
Renderer (React 19, sandbox: true)
  ├── UnifiedChatPane        <-- Hydrated from CanonicalEventLog across Web-AI / Playground / API
  ├── BrainMemoryPanel       <-- Compact left-bottom summary (Goal/Task, Stale badge, Facts, Quick Actions)
  ├── BrainInspectorModal    <-- Full UI: Task DAG | Bi-Temporal Facts | Freshness & RepoMap | Seq Log
  ├── HandoffModal v2        <-- Target-aware ContextCompiler handoff + optional Tighten (API)
  └── SwarmInspectorModal    <-- 0-AI Triage | Worktree Workers | 0-LLM Gate | Blackboard & Safe Merge
          ▲  (typed window.elixir IPC + brain:event push channel)
Preload (src/preload/index.ts + src/shared/ipc.ts)
          ▼
Electron Main Process (Node 22)
  ├── BrainManager (src/main/brain-manager.ts)  <-- Workspace ElixirBrain singleton + legacy migration + WASM paths
  │     └── packages/elixir-brain (ElixirBrain pure-TS + WASM core)
  └── Automatic Hooks:
        ├── workspace.ts       -> open/close Brain, markFileRead on preview/context build
        ├── tool-registry.ts   -> record tool events, markRead/Edited w/ symbolSha256, expose Brain tools
        ├── staging.ts         -> markFileEdited('ai'|'user') on accept, refresh freshness on checkpoint restore
        ├── bridge-runner.ts   -> ContextCompiler prompts, canonical turn recording, limit_hit facts
        └── providers.ts / api-agent.ts / api-router.ts -> ContextCompiler + formatVendorPayload()
```

---

## Small, Impactful Step-by-Step Execution Checklist

### Phase 1 — Standalone Embedding, Packaging & Brain Foundation

- [x] **Step 1.1 — Embed `packages/elixir-brain/` & Configure Build + Packaged WASM**
  - **Goal:** Make `elixir-brain` an internal npm workspace package inside `elixir-forge` with working TypeScript, `electron-vite` main bundling, and packaged WASM resolution.
  - **Completed Files:** `package.json`, `package-lock.json` (removed nested `packages/elixir-brain/package-lock.json`), `electron-builder.yml`, `electron.vite.config.ts`, `src/core/brain-wasm-paths.ts`, `src/main/wasm-paths.ts`, `tests/brain-wasm-paths.test.ts`.
  - **Key Details Verified:**
    - Linked `"workspaces": ["packages/elixir-brain"]` + `"elixir-brain": "^0.1.0"`, added `build:brain` / `test:brain` scripts, and wired `build:brain` ahead of `typecheck`, `test`, and `build` so fresh CI checkouts always compile `packages/elixir-brain/dist/`.
    - Added `extraResources` in `electron-builder.yml` copying `web-tree-sitter.wasm` + only the 6 supported grammars (`typescript`, `tsx`, `javascript`, `python`, `go`, `rust`) into `resources/wasm/`.
    - Added `resolveWasmOptionsFromEnv()` (`src/core/brain-wasm-paths.ts`) and `resolvePackagedWasmOptions()` / `createStandaloneElixirBrain()` (`src/main/wasm-paths.ts`).
    - Added `ssr: { noExternal: ['elixir-brain', 'web-tree-sitter'] }` to `electron.vite.config.ts` `main` config and verified a real Vite 7 SSR CJS bundle (`422.52 kB`, Rollup shimmed `import.meta.url` cleanly via `pathToFileURL(__filename).href`, `ElixirBrain.buildRepoMap()` passed both with explicit WASM overrides and default lookup). Note: `web-tree-sitter.js` emits benign Rollup `eval` warnings during bundling; check symlinked `dependencies` handling during live `electron-builder` packaging.
  - **Verified:** `npm run typecheck` (0 errors), `npm test` (Forge **80/80 PASS** across 32 suites + Brain **30/30 PASS** across 14 suites = **110/110**), `npm run build` clean (Ubuntu 22.04 / Node `v22.22.0`).

- [x] **Step 1.2 — Create `BrainManager` Lifecycle + 1-Time Legacy Memory Migration**
  - **Goal:** Manage one `ElixirBrain` instance per open workspace in Main and auto-migrate `.elixir-forge/memory/` cleanly.
  - **Completed Files:** `src/core/brain-migration.ts`, `src/main/brain-manager.ts`, `src/main/index.ts`, `src/main/ipc/workspace.ts`, `src/shared/ipc.ts` (`BRAIN_EVENT`, `BrainEventEnvelopeDto`), `src/core/workspace-jail.ts` (ignore `.elixir-brain`), `.gitignore`, `electron.vite.config.ts` (`build.externalizeDeps.exclude`), `tests/brain-migration.test.ts`.
  - **Key Details Verified:**
    - `migrateLegacyMemoryToBrain()` performs an idempotent, jail-checked 1-time migration from `.elixir-forge/memory/{state.json,events.jsonl}` into `.elixir-brain/` (goal/nextStep/checklist -> `TaskDagStore`, activeError & reverse-chronological decisions -> `BiTemporalLedger`, normalized existing files -> `FileFreshnessIndex` w/ `symbolSha256`, corrupt-tolerant events -> `CanonicalEventLog`), writes `.migrated-from-forge-v1`, leaves legacy files untouched, and skips non-empty `.elixir-brain/` stores.
    - `BrainManager` serializes workspace open/close calls, forwards all `BrainEventMap` events via `IPC_CHANNELS.BRAIN_EVENT`, opens on folder selection (`workspace.ts` now awaits `onWorkspaceChanged(newRootReal)`), and disposes cleanly on `before-quit`.
    - **Critical bundler fix caught & verified:** Added `main.build.externalizeDeps.exclude: ['elixir-brain', 'web-tree-sitter']` in `electron.vite.config.ts` (because `electron-vite 6` auto-externalizes `dependencies` regardless of `ssr.noExternal`). Confirmed `out/main/index.js` (`803.23 kB`, 63 modules) bundles `ElixirBrain` and `WasmAstLoader` inline with **only** `electron` and Node built-in `require()` calls.
  - **Verified:** `npm run typecheck` (0 errors), `npm test` (Forge **83/83 PASS** across 33 suites + Brain **30/30 PASS** across 14 suites = **113/113**), `npm run build` clean (Ubuntu 22.04 / Node `v22.22.0`).

- [x] **Step 1.3 — Wire `brain:*` IPC Contract & Brain-Backed `MemoryStore` Bridge**
  - **Goal:** Establish `.elixir-brain/` as the single source of truth across IPC and existing `MemoryStore` consumers.
  - **Completed Files:** `src/shared/ipc.ts`, `src/preload/index.ts`, `src/main/ipc/memory.ts`, `src/core/memory-store.ts`, `tests/memory-handoff.test.ts`.
  - **Key Details Verified:**
    - Added 24 typed `BRAIN_*` IPC channels, DTOs (`BrainSummaryDto`, `BrainEventDto`, `BrainEventStreamDto`, `BrainFactDto`, `BrainTaskDto`, `BrainFreshnessDto`, `BrainFreshnessEntryDto`, `BrainRepoMapDto`, `BrainCompiledContextDto`, `BrainEventNameDto`), and `onBrainEvent` listener to `src/shared/ipc.ts`, `src/preload/index.ts`, and `src/main/ipc/memory.ts`.
    - Refactored `src/core/memory-store.ts` into `BrainMemoryStore` (per ADR-003, with deprecated `JsonFileMemoryStore` subclass for backward test compatibility) writing strictly to `.elixir-brain/` (`CanonicalEventLog`, `BiTemporalLedger` for `decisions` & `active-error`, `FileFreshnessIndex` for on-disk files, and `forge-state.json` UI bridge metadata) with zero `.elixir-forge/memory/` writes and seamless Step 1.2 legacy task/fact hydration.
    - Wired `getSharedMemoryStore()` in `src/main/ipc/memory.ts` to share `BrainManager`'s live `ElixirBrain` singleton via `resolveBrain` so `MEMORY_*` handlers, `staging.ts`, `tool-runtime.ts`, `bridge-runner.ts`, and `providers.ts` emit live `BRAIN_EVENT`s against `.elixir-brain/`.
    - Updated `tests/memory-handoff.test.ts` covering cross-instance `.elixir-brain/` persistence, zero legacy writes, bi-temporal decision invalidation & error superseding, freshness tracking (`lastReadSeq > lastEditedSeq` isolation), live `resolveBrain` singleton event forwarding, legacy task hydration, and `buildHandoffBrief`.
  - **Verified:** `npm run typecheck` (0 errors), `npm test` + `node --test` (Forge **84/84 PASS** across 33 suites + Brain **30/30 PASS** across 14 suites = **114/114**), `npm run build` clean (Ubuntu 22.04 / Node `v22.22.0`).

---

### Phase 2 — Automatic Disk Freshness & Cross-Engine Canonical Turn Memory

- [x] **Step 2.1 — Universal SHA-256 + AST `symbolSha256` Freshness Instrumentation**
  - **Goal:** Automatically track file hashes & exported symbol hashes on every read, edit, staging accept, editor save, and checkpoint rollback.
  - **Completed Files:** `src/core/memory-store.ts`, `src/core/tool-registry.ts`, `src/main/ipc/workspace.ts`, `src/main/ipc/staging.ts`, `src/main/tool-runtime.ts`, `src/main/tabs/bridge-runner.ts`, `tests/tool-engine.test.ts`, `tests/staging-diff.test.ts`.
  - **Key Details Verified:**
    - Instrumented `WORKSPACE_READ_FILE` and `WORKSPACE_BUILD_CONTEXT` (`src/main/ipc/workspace.ts`) plus `BridgeRunner.sendPrompt` context injections (`src/main/tabs/bridge-runner.ts`) to call `markFileRead(..., { includeSymbolHash: true })` for non-sensitive workspace files.
    - Added `onFileRead` / `onFileEdited` hooks on `ToolExecutionContext` (`src/core/tool-registry.ts`) wired to `recordBrainFileRead` / `recordBrainFileEdited` (`src/main/tool-runtime.ts`, `src/main/tabs/bridge-runner.ts`) and defaulted `BrainMemoryStore.recordFiles` (`src/core/memory-store.ts`) to `{ includeSymbolHash: true }` with `skipBrainFreshness` deduplication so `ToolRegistry` `read_file` and `auto-apply-checkpoint` track SHA-256 + AST `symbolSha256` without duplicate calls.
    - Added `syncStagingAcceptFreshness()` and `syncCheckpointRestoreFreshness()` (`src/core/memory-store.ts`), wired into `STAGING_ACCEPT` (`'editor'` -> `'user'`, AI edits -> `'ai'`, `'delete'` -> `forgetFile()`) and `CHECKPOINT_RESTORE` (restored -> `markFileEdited(..., 'user', { includeSymbolHash: true })`, removed -> `forgetFile()`) in `src/main/ipc/staging.ts`; live `checkAllFreshness()` / `getStaleAlerts()` exposed via `BRAIN_CHECK_FRESHNESS` / `BRAIN_GET_STALE_ALERTS`.
    - Added freshness & `symbolSha256` tests in `tests/tool-engine.test.ts` and `tests/staging-diff.test.ts`.
  - **Verified:** `npm run typecheck` (0 errors), `npm test` + `node --test` (Forge **86/86 PASS** across 33 suites + Brain **30/30 PASS** across 14 suites = **116/116**), `npm run build` clean (Ubuntu 22.04 / Node `v22.22.0`).

- [ ] **Step 2.2 — Unified Cross-Engine Canonical Turn Persistence & UI Hydration**
  - **Goal:** Persist every user/assistant/tool turn across Web-AI, Ghost/CDP Playgrounds, and API Agents into `CanonicalEventLog` and restore Unified Chat across restarts.
  - **Files:** `src/main/tabs/bridge-runner.ts`, `src/main/ipc/providers.ts`, `src/core/api-agent.ts`, `src/shared/ipc.ts`, `src/preload/index.ts`, `src/renderer/src/App.tsx`, `src/renderer/src/hooks/useApiAgentChat.ts`, `src/renderer/src/hooks/useBridgeTabs.ts`.
  - **Key Details:**
    - Record `user`, `assistant`, `tool_call`, `tool_result`, and `limit_hit` events with accurate `SourceEngine { vendor, model, modelFamily }`.
    - Capture optional `providerMeta` cleanly (e.g., AI Studio `latestThoughts` from `AiStudioNetworkObserver`, or Gemini/Claude reasoning signatures) without polluting canonical text.
    - Hydrate `unifiedMessages` in `App.tsx` from `ElixirBrain.getRecentEvents()` whenever a workspace opens (and clear/reload on workspace switch).
  - **Verify:** `npm run typecheck && npm test && npm run build`.

---

### Phase 3 — Cache-Aware Context Compiler, WASM RepoMap & Native Brain Tools

- [ ] **Step 3.1 — Replace `buildDepth2Tree()` & Flat Memory Prompt with `ContextCompiler` + `WasmRepoMap`**
  - **Goal:** Compile cache-optimized `[Immutable Cache Prefix]` + `[Volatile Tail]` prompts for both `BridgeRunner` (Web-AI / Playground) and `runApiAgentTurn` (API).
  - **Files:** `src/core/init-prompt.ts`, `src/main/tabs/bridge-runner.ts`, `src/core/api-agent.ts`, `src/main/brain-manager.ts`, `tests/api-agent.test.ts`.
  - **Key Details:**
    - Use `ElixirBrain.compileContext()` focusing `repoMapOptions.focusRelPaths` on user-selected context files and active task `ownedFiles[]`.
    - Preserve `BridgeRunner`'s `.elixir-forge/cache/overflow-init.txt` attachment fallback when compiled prompt > `adapter.maxInputChars`.
    - Keep `buildInitPrompt()` pure & deterministic when no Brain workspace is open.
  - **Verify:** `npm run typecheck && npm test && npm run build`.

- [ ] **Step 3.2 — Cross-Vendor Payload Adapters (`ApiRouter`) & Brain-Powered `HandoffModal v2`**
  - **Goal:** Strip incompatible `thoughtSignature`/`thinking.signature` tokens across engine switches, support Claude prompt caching, and power `HandoffModal` directly from `ContextCompiler`.
  - **Files:** `src/core/api-router.ts`, `src/core/api-agent.ts`, `src/core/handoff-brief.ts`, `src/main/ipc/memory.ts`, `src/renderer/src/components/HandoffModal.tsx`, `tests/api-router.test.ts`.
  - **Key Details:**
    - Integrate `formatVendorPayload()` / `sanitizePayloadForTarget()` from `elixir-brain/adapters` into API completions so switching from Gemini/Claude -> OpenAI-compat/Groq/OpenRouter never leaks incompatible opaque keys.
    - Upgrade `HANDOFF_BUILD_BRIEF` to compile a target-aware handoff packet (active task + handoverSummary + stale alerts + active bi-temporal facts + canonical turns) while keeping `Tighten (API)` functional.
  - **Verify:** `npm run typecheck && npm test && npm run build`.

- [ ] **Step 3.3 — Built-in Cognitive Brain Tools in `ToolRegistry`**
  - **Goal:** Let Web-AI, Playgrounds, and API Agents actively query and update the Brain via `mcp_action` JSON calls.
  - **Files:** `src/core/tool-registry.ts`, `src/main/tool-runtime.ts`, `src/main/brain-manager.ts`, `tests/tool-engine.test.ts`.
  - **Key Details:**
    - Register `brain_status`, `brain_query_facts`, `brain_record_fact`, `brain_supersede_fact`, `brain_check_freshness`, `brain_repomap`, and `brain_task_list`/`brain_task_update` in `ToolRegistry` (keeping strict FolderJail & validation).
  - **Verify:** `npm run typecheck && npm test && npm run build`.

---

### Phase 4 — Powerful Cognitive UI (Zero `WebContentsView` Overlap)

- [ ] **Step 4.1 — Upgrade Bottom-Left `SharedMemoryPanel` -> Compact Cognitive Summary Widget**
  - **Goal:** Keep the sidebar fast and uncluttered while surfacing live Brain health, stale alerts, ready task, and quick actions.
  - **Files:** `src/renderer/src/components/SharedMemoryPanel.tsx` (or `BrainMemoryPanel.tsx`), `src/renderer/src/hooks/useWorkspaceStaging.ts`, `src/renderer/src/App.tsx`.
  - **Key Details:**
    - Subscribe to `window.elixir.onBrainEvent(...)` for real-time updates.
    - Display active Goal / Ready Task, Stale File warning count, Active Facts count, `prefixSha256` cache status, and buttons to open `Brain Inspector`, `Swarm`, and `Handoff Brief`.
  - **Verify:** `npm run typecheck && npm test && npm run build`.

- [ ] **Step 4.2 — Build `BrainInspectorModal` & `WorkspacePane` Stale Badges**
  - **Goal:** Give users full control over the super-intelligence layer across all 4 themes (`midnight-cobalt`, `obsidian`, `void-oled`, `arctic-frost`).
  - **Files:** `src/renderer/src/components/BrainInspectorModal.tsx` (new), `src/renderer/src/components/WorkspacePane.tsx`, `src/renderer/src/App.tsx`.
  - **Key Details:**
    - Add `brainInspectorOpen` to `showingOverlay` in `App.tsx`!
    - 4 tabs inside `BrainInspectorModal`:
      1. **Task DAG:** Create tasks, `deps[]`, `ownedFiles[]`, `verifyCmd`, status transitions, handover notes.
      2. **Bi-Temporal Ledger:** Record `constraint`/`decision`/`fact`/`assumption` w/ `confidence`, live deterministic `findPotentialConflicts()` warning before saving, 1-click **Supersede** / **Invalidate**, and lineage viewer.
      3. **Freshness & AST RepoMap:** `fresh`/`stale`/`deleted` list showing `symbolSha256` drift, 1-click mark-fresh/re-read, and PageRank AST RepoMap + token budget preview.
      4. **Timeline (`seq`):** Searchable/filterable canonical event stream.
    - Show subtle `[STALE]` indicators on drifted files in `WorkspacePane.tsx`.
  - **Verify:** `npm run typecheck && npm test && npm run build` + Ubuntu 22 GUI smoke check.

---

### Phase 5 — Universe B Worktree Swarm, 0-LLM Gate & Critic/Arbiter

- [ ] **Step 5.1 — Swarm IPC & Staging/Checkpoint Safe-Merge Bridge (`src/main/ipc/swarm.ts`)**
  - **Goal:** Expose `evaluateSwarmTriage`, `WorktreeManager`, `runDeterministicGate`, `SwarmBlackboard`, and `executeCriticArbiterLoop` to ElixirForge cleanly.
  - **Files:** `src/main/ipc/swarm.ts` (new), `src/main/index.ts`, `src/shared/ipc.ts`, `src/preload/index.ts`, `tests/swarm-integration.test.ts` (new).
  - **Key Details:**
    - Wire Critic/Arbiter callbacks to ElixirForge's `ApiRouter` (or chosen review engine) while keeping Deterministic Gate strictly **0 LLM calls**.
    - Before merging an approved worktree, create a `CheckpointStore` snapshot (or route diffs into `StagingQueue`) and update `FileFreshnessIndex` + `TaskDagStore`.
  - **Verify:** `npm run typecheck && npm test && npm run build`.

- [ ] **Step 5.2 — `SwarmInspectorModal` & Multi-Engine Worker Dispatch**
  - **Goal:** Provide clean UI for safe parallel multi-agent execution.
  - **Files:** `src/renderer/src/components/SwarmInspectorModal.tsx` (new), `src/renderer/src/App.tsx`.
  - **Key Details:**
    - Add `swarmModalOpen` to `showingOverlay` in `App.tsx`.
    - Show 0-AI Triage verdict (why parallel mode is approved or blocked by AST coupling / `ownedFiles[]` overlap / dirty base), isolated worktree worker assignment, 0-LLM Deterministic Gate output, Blackboard findings, Critic/Arbiter verdicts, and 1-click Merge + Checkpoint.
  - **Verify:** `npm run typecheck && npm test && npm run build` + Ubuntu 22 & Windows 11 verification.
