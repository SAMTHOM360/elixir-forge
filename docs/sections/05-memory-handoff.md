# Section 05 — Shared Memory & Cross-AI Handoff Engine

- **Status:** `[~]` Draft 1 complete — **Revamp Queued (Priority #1):** Full standalone `ElixirBrain` integration per [`docs/07-ELIXIRBRAIN-INTEGRATION-ROADMAP.md`](../07-ELIXIRBRAIN-INTEGRATION-ROADMAP.md)
- **Phase:** P3
- **Files Owned:** `src/core/memory-store.ts`, `src/core/handoff-brief.ts`, `src/main/ipc/memory.ts`, `src/renderer/src/components/SharedMemoryPanel.tsx`, `src/renderer/src/components/HandoffModal.tsx`
- **Depends On:** `02-workspace-jail`, `03-staging-diff`, `04-web-tab-bridge`, `06-api-router` (optional compressor)
- **Exposes:** `MemoryStore` interface, `TaskState`, `HandoffBrief` generator, rate-limit alert flow

## Purpose
Keep project goals, completed steps, decisions, changed files, and last errors **outside every chat tab**, so switching from Claude #1 -> Claude #2 -> AI Studio -> Qwen -> GLM -> Free API never loses progress.

## Checklist
- [x] `MemoryStore` interface (`src/core/memory-store.ts`, atomic JSON + append-only JSONL per ADR-003)
- [x] Editable Task Goal, Checklist, Key Decisions, Active Errors panel (`SharedMemoryPanel.tsx`)
- [x] Automatic log of applied/rejected/rolled-back diffs, reads, searches, and limit hits (`staging.ts` + `bridge-runner.ts`)
- [x] Rate-limit banner detection (adapter `limitKeywords`) + **"Switch & Handoff ->"** button (`BridgeComposer.tsx`)
- [x] Handoff modal showing available next tabs/accounts, Chrome CDP, & API fallback count (`HandoffModal.tsx`)
- [x] Compact token-budgeted **Handoff Brief** generator (< 750 tokens default + `Tighten (API)` hook via `06-api-router`)
- [x] One-click switch tab + inject Handoff Brief (plus Copy Brief fallback)

## Open Issues / Notes
- **Superseding Priority Roadmap:** See [`docs/07-ELIXIRBRAIN-INTEGRATION-ROADMAP.md`](../07-ELIXIRBRAIN-INTEGRATION-ROADMAP.md) for the 5-phase, 12-step replacement of `JsonFileMemoryStore` with embedded `ElixirBrain` (`.elixir-brain/` single source of truth, 1-time migration from `.elixir-forge/memory/`, cross-vendor `thoughtSignature` isolation, SHA-256/`symbolSha256` freshness, WASM AST RepoMap + `ContextCompiler`, Task DAG, Cognitive UI, and Worktree Swarm).
- Keep generated Handoff Briefs compact (< 800 tokens default) so free tiers retain maximum working room.

## Verification
- `npm test` (24/24 passed, incl. `tests/memory-handoff.test.ts`), `typecheck`, and `build` passed on Ubuntu 22.04. Live GUI check pending.
