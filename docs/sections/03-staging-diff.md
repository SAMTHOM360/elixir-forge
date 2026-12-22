# Section 03 — Staging Diff & Checkpoints

- **Status:** `[~]` In progress (Chunk 1.3a complete; Chunk 1.3b Monaco DiffEditor next)
- **Phase:** P1
- **Files Owned:** `src/core/staging-queue.ts`, `src/core/checkpoints.ts`, `src/renderer/components/DiffPane.tsx`
- **Depends On:** `02-workspace-jail`, `src/shared/`
- **Exposes:** `PendingEdit`, `StagingQueue` IPC, `Checkpoint` create/restore, Monaco `<DiffEditor />` pane

## Purpose
Core differentiator over `webcode`, `Nexus`, and `fxckmcp`: **every** AI-proposed edit lands here first for side-by-side review before touching disk.

## Checklist
- [~] Data model for `create`, `modify`, `delete` pending edits (`rename` later)
- [x] Conflict detection if disk file changed after edit was staged (all-or-nothing pre-check)
- [ ] Side-by-side & inline Monaco `<DiffEditor />` view (Chunk 1.3b; crisp `SimpleDiffView` live now)
- [x] Accept File / Accept All / Reject File / Reject All actions
- [x] Automatic pre-apply snapshot checkpoint stored under `.elixir-forge/checkpoints/`
- [x] One-click checkpoint rollback (restores exact bytes + line endings, removes created files)
- [ ] Optional Git status/diff indicator when workspace is a Git repo
- [x] Unit tests for stage -> conflict -> accept -> rollback lifecycle (`tests/staging-diff.test.ts`)

## Open Issues / Notes
- Consider hunk-level accept/reject after basic file-level flow is rock-solid.

## Verification
- `npm test` 10/10 passed on Ubuntu 22.04 (Chunk 1.3a). Chunk 1.3b Monaco visual review pending.
