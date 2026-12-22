# ElixirForge — Live Status Dashboard

- **Project Stage:** Phase 0 — Foundation & AI-Sync Docs
- **Primary OS:** Ubuntu 22.04 (Node `v22.22.0`) | **Secondary OS:** Windows 11
- **Last Updated:** 2026-12-22
- **Last Working State:** Complete repo foundation, AI-sync docs, ADRs, 8 section specs, and starter site adapters initialized. No npm packages installed or app source written yet.
- **Active Task:** Confirm license choice (`MIT` vs `AGPL-3.0`/`GPL-3.0`) and scaffold Phase 1 (`package.json`, Electron + React + Vite + TS).
- **Next Immediate Step:** Generate Phase 1 starter code for Sections `01-shell-ui`, `02-workspace-jail`, and `03-staging-diff`.

## Section Progress Matrix
Legend: `[ ]` Not started | `[~]` In progress | `[!]` Blocked | `[x]` Stable

| # | Section | Status | Phase | Ubuntu 22 | Win 11 | Last AI |
|---|---|---|---|---|---|---|
| 01 | Shell & UI (`docs/sections/01-shell-ui.md`) | `[ ]` | P1 | - | - | - |
| 02 | Workspace & Folder Jail (`docs/sections/02-workspace-jail.md`) | `[ ]` | P1 | - | - | - |
| 03 | Staging Diff & Checkpoints (`docs/sections/03-staging-diff.md`) | `[ ]` | P1 | - | - | - |
| 04 | Web-Tab Bridge & Adapters (`docs/sections/04-web-tab-bridge.md`) | `[ ]` | P2 | - | - | - |
| 05 | Memory & Handoff Engine (`docs/sections/05-memory-handoff.md`) | `[ ]` | P3 | - | - | - |
| 06 | Free API Router & Hybrid (`docs/sections/06-api-router.md`) | `[ ]` | P4 | - | - | - |
| 07 | Terminal & Safety Guard (`docs/sections/07-terminal-safety.md`) | `[ ]` | P1/P4 | - | - | - |
| 08 | Packaging & CI (`docs/sections/08-packaging-ci.md`) | `[ ]` | P2/P4 | - | - | - |

## Month-1 Phased Roadmap
- **Phase 1 (Days 1–5):** Core Shell + Folder Jail + File Tree + Staging Diff Queue + Checkpoints + basic unit tests
- **Phase 2 (Days 6–12):** Isolated `WebContentsView` tabs + `adapters/*.json` bridge + structured `read`/`search`/`edit` block parser + Chrome CDP attach mode
- **Phase 3 (Days 13–16):** Externalized `MemoryStore` + rate-limit alert banner + compact Handoff Brief generator + one-click tab/account switching
- **Phase 4 (Days 17–24):** OpenAI-compatible free API router (Gemini/OpenRouter/Groq/OmniRoute) + fallback chain + helper optimizer + Ubuntu/Win11 CI builds

## Blockers
- None.

## Backlog / Known Issues
- License file (`LICENSE`) awaiting user choice (`MIT`, `GPL-3.0`, or `AGPL-3.0`).
- Plan Chrome CDP attach mode in Section 04 to handle Google sign-in restrictions in embedded Chromium.
- Verify Electron sandbox / Wayland vs X11 behavior on Ubuntu 22.04 during Phase 1 first launch.
