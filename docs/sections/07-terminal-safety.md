# Section 07 — Integrated Terminal & Command Safety Guard

- **Status:** `[x]` Draft 1 complete (zero-native-dep guarded runner, quick git/test buttons, single-use approval modal, and 6 new unit tests)
- **Phase:** P1 (basic shell) / P4 (AI command approvals)
- **Files Owned:** `src/core/command-guard.ts`, `src/core/terminal-sessions.ts`, `src/main/terminal/sessions.ts`, `src/main/ipc/terminal.ts`, `src/renderer/src/components/TerminalPane.tsx`, `src/renderer/src/components/CommandApprovalModal.tsx`
- **Depends On:** `02-workspace-jail`, `src/shared/`
- **Exposes:** Interactive terminal sessions (`xterm.js` + `node-pty`), `CommandGuard`, one-use approval tokens

## Purpose
Fast integrated terminal (Bash on Ubuntu 22, PowerShell/CMD on Windows 11) with a catastrophic-command guard inspired by `fxckmcp` for any AI-requested command.

## Checklist
- [x] Cross-OS default shell detection (`bash`/`zsh` on Ubuntu, `pwsh`/`powershell`/`cmd` on Win 11)
- [~] Terminal drawer with copy/clear, command history, quick git/test buttons (`TerminalPane.tsx`; interactive `xterm.js` + `node-pty` optional post-Draft-1)
- [x] AI-requested command execution requires explicit single-use approval token (`fromAi` always gated)
- [x] Pattern-based `CommandGuard` (`rm -rf`, disk formats, force-push, `sudo`, PowerShell `iex`/`Format-Volume`, etc.)
- [x] Single-use approval modal showing exact command, jailed `cwd`, and risk reason (`CommandApprovalModal.tsx`)
- [x] Output truncation helper to keep free-tier AI quotas healthy (`truncateCommandOutput`)
- [x] v2.2 persistent background terminal sessions (`TerminalSessionManager`, 2,000-line `LineRingBuffer`, `run_in_terminal` + `terminal_session` `list`/`read`/`stop`/`close`) wired into `ToolRegistry`
- [x] Unit tests for `CommandGuard` & `TerminalSessionManager` (`tests/command-guard.test.ts`, `tests/terminal-sessions.test.ts`)

## Open Issues / Notes
- Keep `node-pty` as Phase 1b/optional check in case prebuilt binaries need verification on Ubuntu 22 & Win 11.

## Verification
- `npm run typecheck` ✅ | `npm test` (47/47 pass incl. `tests/command-guard.test.ts`, `tests/terminal-sessions.test.ts`) ✅ | `npm run build` ✅
