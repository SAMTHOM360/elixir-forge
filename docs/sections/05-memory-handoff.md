# Section 05 — Shared Memory & Cross-AI Handoff Engine

- **Status:** `[ ]` Not started
- **Phase:** P3
- **Files Owned:** `src/core/memory-store.ts`, `src/core/handoff-brief.ts`, `src/renderer/components/HandoffBar.tsx`
- **Depends On:** `02-workspace-jail`, `03-staging-diff`, `04-web-tab-bridge`, `06-api-router` (optional compressor)
- **Exposes:** `MemoryStore` interface, `TaskState`, `HandoffBrief` generator, rate-limit alert flow

## Purpose
Keep project goals, completed steps, decisions, changed files, and last errors **outside every chat tab**, so switching from Claude #1 -> Claude #2 -> AI Studio -> Qwen -> GLM -> Free API never loses progress.

## Checklist
- [ ] `MemoryStore` interface (per ADR-003: atomic JSON + append-only JSONL)
- [ ] Editable Task Goal, Checklist, Key Decisions, Active Errors panel
- [ ] Automatic log of applied/rejected diffs and recent read files
- [ ] Rate-limit banner detection (adapter `limitKeywords`) + manual **"Limit Hit -> Switch"** button
- [ ] Handoff alert modal showing available next tabs/accounts/API fallbacks
- [ ] Compact token-budgeted **Handoff Brief** generator (optional free-API summarization hook)
- [ ] One-click switch tab + prefill Handoff Brief

## Open Issues / Notes
- Keep generated Handoff Briefs compact (< 800 tokens default) so free tiers retain maximum working room.

## Verification
- Mid-task switch from Tab A -> Tab B preserves goal, files changed, and exact next step.
