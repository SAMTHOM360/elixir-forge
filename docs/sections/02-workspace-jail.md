# Section 02 — Workspace & Folder Jail

- **Status:** `[ ]` Not started
- **Phase:** P1
- **Files Owned:** `src/core/workspace-jail.ts`, `src/core/eol.ts`, `src/main/ipc/workspace.ts`
- **Depends On:** `src/shared/`
- **Exposes:** `normalizeRelPath()`, `assertInsideJail()`, `readTextPreserveEol()`, file tree listing, fast search, `.gitignore`/secret filtering

## Purpose
Provide safe, OS-agnostic project file access strictly jailed inside the user's selected root folder (inspired by `fxckmcp`'s Folder Jail).

## Checklist
- [ ] Folder picker dialog + recent workspaces list
- [ ] Canonical `realpath` jail validation (blocks `..`, absolute paths, symlink escapes)
- [ ] POSIX `/` relative path normalization on both Ubuntu 22 and Windows 11
- [ ] Preserve original `LF` vs `CRLF` line endings on read/write
- [ ] Ignore `node_modules`, `.git`, build artifacts, and optional `.env`/secret guardrails
- [ ] Context file picker with quick token estimate
- [ ] Unit tests for path normalization, jail escape attempts, and EOL preservation

## Open Issues / Notes
- Handle case-insensitive Windows paths carefully when comparing roots.

## Verification
- Unit tests in `tests/workspace-jail.test.ts` pass on Ubuntu 22.04 & Windows 11.
