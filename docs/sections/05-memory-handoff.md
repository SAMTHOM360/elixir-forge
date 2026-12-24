# Section 05 — Shared Memory & Cross-AI Handoff Engine

- **Status:** `[~]` In progress (Chunk 3.1 core + IPC + SharedMemoryPanel + HandoffModal + tests done; live GUI verification pending)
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
- [~] Handoff modal showing available next tabs/accounts & Chrome CDP (`HandoffModal.tsx`; API fallback options arrive in Phase 4)
- [~] Compact token-budgeted **Handoff Brief** generator (< 750 tokens default; optional free-API summarization hook arrives in Phase 4)
- [x] One-click switch tab + inject Handoff Brief (plus Copy Brief fallback)

## Open Issues / Notes
- Keep generated Handoff Briefs compact (< 800 tokens default) so free tiers retain maximum working room.

## Verification
- `npm test` (24/24 passed, incl. `tests/memory-handoff.test.ts`), `typecheck`, and `build` passed on Ubuntu 22.04. Live GUI check pending.
