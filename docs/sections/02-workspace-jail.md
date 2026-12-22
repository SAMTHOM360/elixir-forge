# Section 02 — Workspace & Folder Jail

- **Status:** `[~]` In progress (core + IPC + UI + tests passing; pending manual GUI test & search)
- **Phase:** P1
- **Files Owned:** `src/core/workspace-jail.ts`, `src/core/eol.ts`, `src/main/ipc/workspace.ts`
- **Depends On:** `src/shared/`
- **Exposes:** `normalizeRelPath()`, `assertInsideJail()`, `readTextPreserveEol()`, file tree listing, fast search, `.gitignore`/secret filtering

## Purpose
Provide safe, OS-agnostic project file access strictly jailed inside the user's selected root folder (inspired by `fxckmcp`'s Folder Jail).

## Checklist
- [~] Folder picker dialog (recent workspaces list pending)
- [x] Canonical `realpath` jail validation (blocks `..`, absolute paths, drive letters, symlink escapes)
- [x] POSIX `/` relative path normalization on both Ubuntu 22 and Windows 11
- [~] Preserve original `LF` vs `CRLF` line endings (read + helpers done; write used by Section 03)
- [x] Ignore `node_modules`, `.git`, build artifacts, and `.env`/secret guardrails (blocked from context)
- [x] Context file picker with quick token estimate + Copy Context bundle button
- [x] Unit tests for path normalization, jail escape attempts, filters, tree, and EOL preservation (`tests/workspace-jail.test.ts`)

## Open Issues / Notes
- Handle case-insensitive Windows paths carefully when comparing roots.

## Verification
- `npm test` (8/8 passed on Ubuntu 22.04 in 58ms). Windows 11 run pending.
