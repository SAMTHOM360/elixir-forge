# ELIXIRBRAIN — 0-to-Z MEGA TASK TRACKER

> **Single Source of Truth:** This project is built **0 to Z** under this unified architecture tracker — NO rushed or half-wired "v1/v2" shortcuts. Every seam below must knit cleanly with exact TypeScript contracts, deterministic checks, and zero hallucination across AI handoffs.

---

## Anti-Hallucination & Quota-Safe Continuity Rules (For Every AI)
1. **Read contracts before coding:** Never guess a type, path, or export from another phase — read `src/types/contracts.ts` and the exact target files.
2. **Verify everything deterministically:** Run `npm run typecheck && npm test && npm run build` after changes; never claim a test or build passed without running it.
3. **Quota-hit handoff discipline:** Whenever an AI approaches its limit, it updates the **Live Handoff State** section at the bottom of this file with exact completed files, verified command results, and the exact next seam.
4. **Zero token waste + full working freedom:** Keep working cleanly within real tool outputs (don't read `node_modules/` or `dist/`, don't ask redundant questions, don't pad prose). Never restrict reasoning at the cost of guessing.

---

## Architecture Knitting Map (How All Phases Connect)
```
ElixirBrain (src/brain.ts)  <--- Pure-TS Embeddable API (for ElixirForge) & stdio MCP / CLI
  ├── FolderJail (src/security/folder-jail.ts)           [Phase 1] All FS paths pass here first
  ├── AtomicJsonl (src/storage/atomic-jsonl.ts)          [Phase 1] Crash-safe writes + per-path append mutex
  ├── CanonicalEventLog (src/memory/event-log.ts)        [Phase 1] Monotonic seq + strips vendor thoughtSignatures
  ├── BiTemporalLedger (src/memory/bitemporal-ledger.ts) [Phase 1] validFromSeq / invalidatedAtSeq / supersededBy
  ├── FileFreshnessIndex (src/freshness/file-freshness.ts)[Phase 1] contentSha256 + symbolSha256 freshness alerts
  ├── WasmRepoMap (src/ast/repo-map.ts)                  [Phase 2] web-tree-sitter AST + import graph ranking (0 AI)
  ├── TaskDagStore (src/tasks/task-dag.ts)               [Phase 2] Beads-style DAG + ownedFiles[] guard (0 AI)
  ├── ContextCompiler (src/compiler/context-compiler.ts) [Phase 3] Immutable cache prefix + volatile tail + budgets
  ├── StdioMcpServer (src/mcp/server.ts) + CLI           [Phase 3] Zero-stdout-leak JSON-RPC 2.0 server
  └── WorktreeSwarm (src/swarm/*)                        [Phase 4] git worktree + 0-AI Gate + Critic/Arbiter
```

---

## Master 0-to-Z Build Checklist

### Part A — Foundation, Folder Jail, Canonical Memory & SHA-256 Freshness (0 AI Calls)
- [x] `AGENTS.md`, `.editorconfig`, `.gitattributes`, `.gitignore`, `package.json`, `tsconfig.json`, `tsconfig.test.json`
- [x] `src/types/contracts.ts`: `UnifiedEvent`, `TemporalFact`, `FileFreshnessEntry`, `TaskNode` (shared contract ready for Part B), `BrainError`, `BrainEventMap`
- [x] `src/security/folder-jail.ts`: cross-OS POSIX normalization, Windows drive/UNC/case guards, symlink-safe `realpath` parent-walk resolution, ignore & sensitive file filters
- [x] `src/storage/atomic-jsonl.ts`: temp+fsync+rename atomic writes, per-file serialized JSONL appends, partial/corrupt tail isolation on crash recovery
- [x] `src/memory/event-log.ts`: monotonic `seq`, append-only `.elixir-brain/events.jsonl`, `compileForEngine()` stripping incompatible `providerMeta` (`thoughtSignature`) on vendor/model switch
- [x] `src/memory/bitemporal-ledger.ts`: `.elixir-brain/ledger.jsonl`, `recordFact()`, `supersede()`, `invalidate()`, `getActiveFacts()`, `getFactHistory()`, deterministic `findPotentialConflicts()`
- [x] `src/freshness/file-freshness.ts`: `.elixir-brain/freshness.json`, SHA-256 content tracking, `'fresh' | 'stale' | 'deleted' | 'untracked'` status vs live disk
- [x] `src/brain.ts` & `src/index.ts`: pure-TS `ElixirBrain` facade with `AbortSignal`, typed events, zero `stdout` writes
- [x] Unit tests covering every module & edge case (`npm run verify`: 10/10 PASS across 6 suites, 0 typecheck errors, clean build)

### Part B — WASM AST RepoMap & Dependency Task DAG (0 AI Calls)
- [x] Added pure-WASM `web-tree-sitter@0.27.3` + `@vscode/tree-sitter-wasm@0.3.1` (TS/TSX/JS/Python/Go/Rust; ABI 14 & 15 verified live, zero C++ native addons / zero `node-gyp`)
- [x] `src/ast/wasm-loader.ts`: cross-OS WASM locator (supports dev, `dist/`, `.cache/tests/`, and packaged `ElixirForge` overrides via `runtimeWasmPath`/`grammarDir`)
- [x] `src/ast/symbol-extractor.ts`: exact exported symbols/DTOs/classes/methods/structs/traits + imports + references + comment/whitespace/line-invariant `symbolSha256`
- [x] `src/ast/repo-map.ts`: directed import/reference PageRank centrality ranking + incremental SHA-256 AST cache + strict token-budgeted RepoMap formatter
- [x] `src/tasks/task-dag.ts`: `.elixir-brain/tasks.jsonl` Beads-style DAG (`deps[]`, cycle DFS rejection, `ownedFiles[]` exact & dir-prefix collision guard, `getReadyTasks()`, handover summaries, status transitions)
- [x] Wired `ElixirBrain` methods (`buildRepoMap`, `computeSymbolSha256`, `includeSymbolHash` on `markFileRead`/`markFileEdited`, `createTask`, `updateTaskDeps`, `getTask`, `listTasks`, `getReadyTasks`, `claimTask`, `markTaskGateFailed`, `submitTaskForReview`, `completeTask`)
- [x] Unit tests (`tests/ast-repomap.test.ts`, `tests/task-dag.test.ts`): 14/14 PASS across 8 suites (`npm run verify` clean)

### Part C — Cache-Aware Context Compiler, Cross-Vendor Adapters & `stdio` MCP Server
- [x] `src/compiler/context-compiler.ts`: splits prompt payload into `[Immutable Cache Prefix]` (system contract + ranked AST RepoMap + frozen contracts) and `[Volatile Tail]` (ready task + active bi-temporal decisions + `[STALE ON DISK]` alerts + last K canonical turns)
- [x] `src/compiler/vendor-adapters.ts`: canonical -> Gemini / Claude / OpenAI-compatible payload formatting with strict `thoughtSignature` isolation/stripping across `{ vendor, modelFamily }` and Claude `cache_control: { type: 'ephemeral' }`
- [x] `src/mcp/server.ts`: standalone `stdio` JSON-RPC 2.0 MCP server (`elixir-brain-mcp`) exposing 18 tools (`brain_status`, `brain_record_event`, `brain_record_fact`, `brain_supersede_fact`, `brain_invalidate_fact`, `brain_query_facts`, `brain_check_freshness`, `brain_mark_file`, `brain_repomap`, `brain_task_*`, `brain_compile_context`) with FIFO request serialization + immediate `notifications/cancelled` abort handling
- [x] `src/cli/index.ts` & `package.json`: lightweight `elixir-brain` CLI (`init`, `status`, `freshness`, `repomap`, `mcp`) + `exports` (`.`, `./compiler`, `./adapters`, `./mcp`, `./cli`) & `bin` (`elixir-brain`, `elixir-brain-mcp`)
- [x] Unit + live spawned `stdio` tests (`tests/context-compiler.test.ts`, `tests/vendor-adapters.test.ts`, `tests/mcp-server.test.ts`, `tests/cli.test.ts`): **23/23 PASS** across **12/12 suites** (`npm run verify` clean)

### Part D — Universe B Worktree Swarm + Zero-AI Deterministic Gate + Critic/Arbiter
- [x] `src/swarm/triage.ts`: complexity/coupling guard rejecting parallelization on tightly sequential edits (DeepMind/MIT safeguard: 1-task, DAG dependency chains, unbounded/overlapping `ownedFiles[]`, dirty base workspace, AST import/symbol cross-task edges, coupling/complexity floors)
- [x] `src/swarm/worktree-manager.ts`: `git worktree` create/list/merge/cleanup + `.env`/lockfile/dependency/untracked symlink or copy policy (with Windows junction/EPERM copy fallback & safe symlink unlink) + `ownedFiles[]` diff enforcement + clean merge/abort rollback
- [x] `src/swarm/deterministic-gate.ts`: runs `typecheck`/lint/test commands and `ownedFiles[]` diff guard inside isolated worktree with **0 LLM calls** before waking Critic/Arbiter
- [x] `src/swarm/blackboard.ts`: crash-safe `.elixir-brain/swarm-blackboard.jsonl` findings/decisions ledger + compact diff-only Critic & Arbiter review loop (~2K–4K tokens)
- [x] Wired `src/swarm/index.ts`, `ElixirBrain` Part D facade methods (`evaluateSwarmTriage`, `createWorktree`, `listWorktrees`, `checkWorktreeOwnership`, `getWorktreeDiff`, `runDeterministicGate`, `postBlackboardEntry`, `resolveBlackboardEntry`, `queryBlackboard`, `buildReviewPacket`, `runCriticArbiterReview`, `mergeWorktree`, `cleanupWorktree`), `package.json` `./swarm` export, CLI (`triage`, `worktree`, `gate`, `blackboard`), and MCP server (29 total tools)
- [x] Integration tests on real temp git repositories (`tests/swarm-triage.test.ts`, `tests/swarm-worktree.test.ts`): **28/28 PASS** across **14/14 suites** (`npm run verify` clean)

---

## Design Decisions & Deferred Trade-Offs
- **`appendJsonlLine` per-line `fsync` omitted (`src/storage/atomic-jsonl.ts`):**
  - **What:** `appendJsonlLine()` serializes appends with `withFileLock()` and writes via `appendFile()` without calling `fsync` per line (unlike `atomicWriteFile()`, which uses temp-file + `handle.sync()` + `rename` for full JSON snapshots).
  - **Why:** Per-line `fsync` forces a physical disk flush on every event/fact/task/blackboard append, hurting throughput for normal coding-agent workloads; hard OS power-loss mid-append is an extreme edge case.
  - **How handled / revisit criteria:** `readJsonlSafe()` parses JSONL line-by-line and isolates any truncated or corrupt tail line into `corruptLines` without losing prior valid history. Intentionally deferred — revisit only if strict power-cut durability on every individual JSONL line is required later.

---

## Live Handoff State
- **Last Updated:** 2027-01-02
- **Current Phase:** Parts A, B, C & D Complete (0-to-Z Master Checklist Finished)
- **Last Verified State:** `npm run verify` PASS (`tsc --noEmit` 0 errors, `node --test` **30/30 PASS** across 14 suites, `dist/` built cleanly on Ubuntu 22 / Node `v22.22.0`; Win 11 path/junction/EPERM/`.cmd` quoting rules unit-tested/implemented, live Win 11 run pending)
- **Next Immediate Action:** Optional live Windows 11 smoke check (`npm run verify`) or embedding `elixir-brain` (`elixir-brain`, `elixir-brain/swarm`, `elixir-brain/mcp`) into `ElixirForge`.

---

## Progression Log
- **2027-01-02 — Full Audit Hardening Pass Completed & Verified:**
  - `src/swarm/worktree-manager.ts`: switched `squash` merge conflict/commit failure rollback from `git merge --abort` to `git reset --merge` (since squash merges have no `MERGE_HEAD`) and wrapped post-squash `git commit` with rollback; clarified conservative diff-union comment.
  - `src/freshness/file-freshness.ts` & `src/brain.ts`: fixed `markRead()` so changed disk content without a new `symbolSha256` clears the stale old symbol hash (preserving it only when content is unchanged); added `FileFreshnessIndex.getMaxObservedSeq()` into `ElixirBrain.open()` `eventLog.syncMinSeq(...)`.
  - `src/swarm/deterministic-gate.ts`: enforced `resolveJailedPath(worktreePath, spec.cwdRel, { allowRoot: true })` (blocking symlink escapes in `cwdRel`) and added `quoteWindowsCmdArg()` + `resolveGateInvocation()` (`cmd.exe /d /s /c` + `windowsVerbatimArguments: true`, rejecting NUL/newlines) for Win32 `.cmd` shims (`npm`/`npx`/`pnpm`/`yarn`) without `DEP0190` or spaces bugs.
  - Added regression tests in `tests/file-freshness.test.ts` and `tests/swarm-worktree.test.ts`.
  - Verified: `npm run verify` -> `tsc --noEmit` 0 errors, `node --test` **30/30 PASS** (14/14 suites, 1414ms), `tsc` build clean (`dist/`).
- **2027-01-02 — Part D Completed & Verified:**
  - Exported `resolveImportSpecifier` in `src/ast/repo-map.ts`, added Part D summary fields (`activeWorktreeCount`, `unresolvedBlackboardCount`) and typed swarm events to `src/types/contracts.ts`.
  - Implemented `src/swarm/triage.ts` (`evaluateSwarmTriage`) with 0-AI complexity, DAG sequentiality, `ownedFiles[]` collision, dirty base workspace, and AST import/symbol cross-task coupling guards.
  - Implemented `src/swarm/worktree-manager.ts` (`WorktreeManager`, `isRelPathOwned`) managing `.elixir-brain/worktrees.json`, isolated `git worktree` lifecycle, cross-OS `.env`/lockfile/dependency/untracked provisioning (with Windows junction + EPERM-to-copy fallback & safe symlink/junction unlinking), `ownedFiles[]` diff enforcement (including tampered gitignored provisioned files), and `no-ff`/`ff-only`/`squash` merge with `git merge --abort` safety.
  - Implemented `src/swarm/deterministic-gate.ts` (`runDeterministicGate`) running `typecheck`/lint/test/`verifyCmd` steps and ownership diff enforcement inside isolated worktrees with `llmCallsMade: 0`.
  - Implemented `src/swarm/blackboard.ts` (`SwarmBlackboard`, `buildCompactReviewPacket`, `executeCriticArbiterLoop`) persisting `.elixir-brain/swarm-blackboard.jsonl`, building strictly budgeted diff-only review packets (~2K–4K tokens), and running the Gate-First Critic & Arbiter review loop.
  - Wired `src/swarm/index.ts`, `src/brain.ts`, `src/index.ts`, `package.json` (`./swarm`), `src/cli/index.ts` (`triage`, `worktree`, `gate`, `blackboard`), and `src/mcp/server.ts` (11 new Part D MCP tools; 29 total tools).
  - Added `tests/swarm-triage.test.ts` and `tests/swarm-worktree.test.ts` covering real temp git repositories (`worktree` isolation, `.env`/lockfile/`node_modules` provisioning, `ownedFiles[]` & `.env` tamper enforcement, 0-LLM gate bounce, compact diff-only Critic/Arbiter bounce+approve, clean merge + SHA-256 freshness & Task DAG unblocking, merge conflict abort rollback, and Part D MCP/CLI checks).
  - Verified: `npm run verify` -> `tsc --noEmit` 0 errors, `node --test` **28/28 PASS** (14/14 suites), `tsc` build clean (`dist/`).
- **2027-01-02 — Part C Completed & Verified:**
  - Implemented `src/compiler/context-compiler.ts` (`ContextCompiler`, `estimateTokens`) splitting payloads into byte-stable `[Immutable Cache Prefix]` (with `FolderJail` + sensitive-file checks on `frozenContractFiles`, ranked AST RepoMap, and independent `prefixTokenBudget`) and `[Volatile Tail]` (`[STALE ON DISK]` alerts, ready task selection, prioritized active bi-temporal facts, and newest-first turn budgeting).
  - Implemented `src/compiler/vendor-adapters.ts` (`formatGeminiPayload`, `formatClaudePayload`, `formatOpenAIPayload`, `formatVendorPayload`) with discriminated union outputs, Claude `ephemeral` prompt cache control on the immutable prefix, and defense-in-depth stripping of incompatible `thoughtSignature` / `thinking.signature` / stray opaque payload keys.
  - Implemented `src/mcp/server.ts` (`ElixirBrainMcpServer` / `elixir-brain-mcp`) and `src/cli/index.ts` (`runCli` / `elixir-brain`), wired `ElixirBrain.compileContext()` + `contextCompiled` event, updated `src/index.ts` and `package.json` `exports`/`bin`.
  - Added 4 test suites (`tests/context-compiler.test.ts`, `tests/vendor-adapters.test.ts`, `tests/mcp-server.test.ts`, `tests/cli.test.ts`) covering prefix invariance, strict budgets, cross-vendor stripping, MCP protocol/cancellation, and live spawned `stdio` child processes.
  - Verified: `npm run verify` -> `tsc --noEmit` 0 errors, `node --test` **23/23 PASS** (12/12 suites, 415ms), `tsc` build clean (`dist/`), plus live `dist/cli/index.js`, `dist/mcp/server.js`, and package subpath import checks.
- **2027-01-02 — Part B Completed & Verified:**
  - Installed `web-tree-sitter@0.27.3` + `@vscode/tree-sitter-wasm@0.3.1` (pure WASM, 0 vulnerabilities, 0 `node-gyp`). Verified ABI 14 (`typescript`, `tsx`) & ABI 15 (`javascript`, `python`, `go`, `rust`) load cleanly.
  - Added `src/ast/wasm-loader.ts`, `src/ast/symbol-extractor.ts`, `src/ast/repo-map.ts`, `src/tasks/task-dag.ts`, and wired into `src/types/contracts.ts`, `src/brain.ts`, and `src/index.ts`.
  - Added `tests/ast-repomap.test.ts` and `tests/task-dag.test.ts`.
  - Verified: `npm run verify` -> `tsc --noEmit` 0 errors, `node --test` **14/14 PASS** (8/8 suites, 290ms), `tsc` build clean (`dist/`).
- **2027-01-02 — Part A Completed & Verified:**
  - Established `AGENTS.md`, `docs/ELIXIRBRAIN-MEGA-TRACKER.md`, `.editorconfig`, `.gitattributes`, `.gitignore`, `package.json` (0 runtime deps, Node `>= 22` ESM), `tsconfig.json`, `tsconfig.test.json`.
  - Implemented pure-TS Part A core: `src/types/contracts.ts`, `src/security/folder-jail.ts`, `src/storage/atomic-jsonl.ts`, `src/memory/event-log.ts`, `src/memory/bitemporal-ledger.ts`, `src/freshness/file-freshness.ts`, `src/brain.ts`, `src/index.ts`.
  - Added 6 test suites (`tests/*.test.ts`): `folder-jail`, `atomic-jsonl`, `event-log`, `bitemporal-ledger`, `file-freshness`, `elixir-brain`.
  - Verified: `npm run verify` -> `tsc --noEmit` 0 errors, `node --test` **10/10 PASS** (6/6 suites), `tsc` build clean (`dist/`).
