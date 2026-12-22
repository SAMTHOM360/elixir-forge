# Section 03 — Staging Diff & Checkpoints

- **Status:** `[ ]` Not started
- **Phase:** P1
- **Files Owned:** `src/core/staging-queue.ts`, `src/core/checkpoints.ts`, `src/renderer/components/DiffPane.tsx`
- **Depends On:** `02-workspace-jail`, `src/shared/`
- **Exposes:** `PendingEdit`, `StagingQueue` IPC, `Checkpoint` create/restore, Monaco `<DiffEditor />` pane

## Purpose
Core differentiator over `webcode`, `Nexus`, and `fxckmcp`: **every** AI-proposed edit lands here first for side-by-side review before touching disk.

## Checklist
- [ ] Data model for `create`, `modify`, `delete`, `rename` pending edits
- [ ] Conflict detection if disk file changed after edit was staged
- [ ] Side-by-side & inline Monaco `<DiffEditor />` view
- [ ] Accept File / Accept All / Reject File / Reject All actions
- [ ] Automatic pre-apply snapshot checkpoint stored under `.elixir-forge/checkpoints/`
- [ ] One-click checkpoint rollback (restores exact bytes + line endings)
- [ ] Optional Git status/diff indicator when workspace is a Git repo
- [ ] Unit tests for stage -> conflict -> accept -> rollback lifecycle

## Open Issues / Notes
- Consider hunk-level accept/reject after basic file-level flow is rock-solid.

## Verification
- Unit tests pass + manual visual review in Monaco on Ubuntu 22.04.
