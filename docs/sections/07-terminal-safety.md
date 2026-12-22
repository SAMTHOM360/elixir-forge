# Section 07 — Integrated Terminal & Command Safety Guard

- **Status:** `[ ]` Not started
- **Phase:** P1 (basic shell) / P4 (AI command approvals)
- **Files Owned:** `src/core/command-guard.ts`, `src/main/pty.ts`, `src/renderer/components/TerminalPane.tsx`
- **Depends On:** `02-workspace-jail`, `src/shared/`
- **Exposes:** Interactive terminal sessions (`xterm.js` + `node-pty`), `CommandGuard`, one-use approval tokens

## Purpose
Fast integrated terminal (Bash on Ubuntu 22, PowerShell/CMD on Windows 11) with a catastrophic-command guard inspired by `fxckmcp` for any AI-requested command.

## Checklist
- [ ] Cross-OS default shell detection (`bash`/`zsh` on Ubuntu, `pwsh`/`powershell`/`cmd` on Win 11)
- [ ] `xterm.js` resizable drawer with clean copy/paste & clear
- [ ] AI-requested command execution OFF by default (explicit opt-in)
- [ ] Pattern-based `CommandGuard` (`rm -rf`, disk formats, force-push, `sudo`, etc.)
- [ ] Single-use approval modal showing exact command, cwd, and risk reason
- [ ] Output truncation / compression helper to keep free-tier AI quotas healthy
- [ ] Unit tests for `CommandGuard` rules across POSIX and PowerShell patterns

## Open Issues / Notes
- Keep `node-pty` as Phase 1b/optional check in case prebuilt binaries need verification on Ubuntu 22 & Win 11.

## Verification
- Dangerous commands pause for approval; safe commands run inside jailed cwd.
