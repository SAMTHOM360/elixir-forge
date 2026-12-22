# ElixirForge — Live Status Dashboard

- **Project Stage:** Phase 2 — Web-Tab Bridge & Multi-Account AI Tabs
- **Primary OS:** Ubuntu 22.04 (Node `v22.22.0`) | **Secondary OS:** Windows 11
- **Last Updated:** 2026-12-22
- **Last Working State:** Phase 2 Chunk 2.3 built, verified (`typecheck`, `npm test` 21/21, `build` exited 0), and committed. Includes prompt inject, DOM/CDP capture -> Monaco Staging Diff, Paste Clipboard fallback, Real Chrome CDP launch/attach, right-click multi-selection context menu (`FilePreviewPane.tsx`), and prompt-example capture leak guard.
- **Active Task:** Fix remaining Chunk 2.3 bugs and release patches before starting Phase 3.
- **Next Immediate Step:** Triage and fix remaining Chunk 2.3 bugs, then enter Phase 3 Chunk 3.1 (`05-memory-handoff`).

## Section Progress Matrix
Legend: `[ ]` Not started | `[~]` In progress | `[!]` Blocked | `[x]` Stable

| # | Section | Status | Phase | Ubuntu 22 | Win 11 | Last AI |
|---|---|---|---|---|---|---|
| 01 | Shell & UI (`docs/sections/01-shell-ui.md`) | `[~]` | P1 | GUI Verified | - | Gemini |
| 02 | Workspace & Folder Jail (`docs/sections/02-workspace-jail.md`) | `[x]` | P1 | GUI Verified | - | Gemini |
| 03 | Staging Diff & Checkpoints (`docs/sections/03-staging-diff.md`) | `[x]` | P1 | GUI Verified | - | Gemini |
| 04 | Web-Tab Bridge & Adapters (`docs/sections/04-web-tab-bridge.md`) | `[~]` | P2 | Tabs+CDP Build OK | - | Gemini |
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
- Plan Chrome CDP attach mode in Section 04 to handle Google sign-in restrictions in embedded Chromium.
- Harmless Electron 45 log on Ubuntu 22.04: `Installed VAAPI version is too old (min 1.17, installed 1.14)` (video decode only; UI unaffected).
- Optimization backlog (`08-packaging-ci`): `import 'monaco-editor'` emits unused `ts/css/html/json` workers on disk (not loaded at startup). Switch to `monaco-editor/editor/editor.api` + basic-languages later to shrink packaged installer size.
- `npm audit` reported 2 advisories (1 moderate, 1 high) after installing `monaco-editor` 0.58.0; inspect during packaging/security pass.
