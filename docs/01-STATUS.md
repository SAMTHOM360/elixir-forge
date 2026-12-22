# ElixirForge — Live Status Dashboard

- **Project Stage:** Phase 1 — Core IDE & Safety Foundation
- **Primary OS:** Ubuntu 22.04 (Node `v22.22.0`) | **Secondary OS:** Windows 11
- **Last Updated:** 2026-12-22
- **Last Working State:** Chunk 1.3a (`03-staging-diff` core + IPC + `StagingPane` + `SimpleDiffView` + checkpoint rollback) verified (`typecheck`, `npm test` 10/10, `build` all exited 0). Ready for GUI test & commit.
- **Active Task:** Smoke test Chunk 1.3a (`Test` stage button -> diff review -> Accept -> Rollback), then commit and do Chunk 1.3b (lazy-loaded local Monaco `<DiffEditor />`).
- **Next Immediate Step:** Chunk 1.3b — bundle `monaco-editor` locally (offline/CSP-safe, zero CDN) and swap into `DiffPane` with side-by-side & inline toggle.

## Section Progress Matrix
Legend: `[ ]` Not started | `[~]` In progress | `[!]` Blocked | `[x]` Stable

| # | Section | Status | Phase | Ubuntu 22 | Win 11 | Last AI |
|---|---|---|---|---|---|---|
| 01 | Shell & UI (`docs/sections/01-shell-ui.md`) | `[~]` | P1 | GUI Verified | - | Gemini |
| 02 | Workspace & Folder Jail (`docs/sections/02-workspace-jail.md`) | `[~]` | P1 | GUI Verified | - | Gemini |
| 03 | Staging Diff & Checkpoints (`docs/sections/03-staging-diff.md`) | `[~]` | P1 | Tests+Build OK | - | Gemini |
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
- Plan Chrome CDP attach mode in Section 04 to handle Google sign-in restrictions in embedded Chromium.
- Harmless Electron 45 log on Ubuntu 22.04: `Installed VAAPI version is too old (min 1.17, installed 1.14)` (video decode only; UI unaffected).
