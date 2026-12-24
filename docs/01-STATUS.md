# ElixirForge — Live Status Dashboard

- **Project Stage:** Phase 3 — Shared Memory & Cross-AI Handoff Engine (Phase 2 wrapped for Draft 1)
- **Primary OS:** Ubuntu 22.04 (Node `v22.22.0`) | **Secondary OS:** Windows 11
- **Last Updated:** 2026-12-23
- **Last Working State:** Phase 3 Chunk 3.1 (`05-memory-handoff`) built & verified (`typecheck`, `npm test` 24/24, `build` exited 0). Added `JsonFileMemoryStore` (`.elixir-forge/memory/`), `< 750`-token `buildHandoffBrief()`, automatic read/search/stage/accept/reject/rollback/limit_hit logging, `SharedMemoryPanel`, and `HandoffModal`.
- **Active Task:** Visually verify Shared Memory + Cross-AI Handoff flow in `npm run dev`, then commit Chunk 3.1 and move to Phase 4.
- **Next Immediate Step:** Phase 4 Chunk 4.1 (`06-api-router`: OpenAI-compatible free-tier API router, OmniRoute preset, ordered fallback chain, and brief compression hook).

## Section Progress Matrix
Legend: `[ ]` Not started | `[~]` In progress | `[!]` Blocked | `[x]` Stable

| # | Section | Status | Phase | Ubuntu 22 | Win 11 | Last AI |
|---|---|---|---|---|---|---|
| 01 | Shell & UI (`docs/sections/01-shell-ui.md`) | `[~]` | P1 | GUI Verified | - | Gemini |
| 02 | Workspace & Folder Jail (`docs/sections/02-workspace-jail.md`) | `[x]` | P1 | GUI Verified | - | Gemini |
| 03 | Staging Diff & Checkpoints (`docs/sections/03-staging-diff.md`) | `[x]` | P1 | GUI Verified | - | Gemini |
| 04 | Web-Tab Bridge & Adapters (`docs/sections/04-web-tab-bridge.md`) | `[x]` | P2 | GUI Verified (Claude+AI Studio) | - | Gemini |
| 05 | Memory & Handoff Engine (`docs/sections/05-memory-handoff.md`) | `[~]` | P3 | Tests+Build OK | - | Gemini |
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
- Post-Draft-1 polish pass (`04-web-tab-bridge`): live-verify `qwen.json` and `glm.json` selectors, add optional jailed auto-accept mode (through Staging Diff), and add Phase 4 API-powered dynamic adapter self-healing when web playground selectors change.
- Harmless Electron 45 log on Ubuntu 22.04: `Installed VAAPI version is too old (min 1.17, installed 1.14)` (video decode only; UI unaffected).
- Optimization backlog (`08-packaging-ci`): `import 'monaco-editor'` emits unused `ts/css/html/json` workers on disk (not loaded at startup). Switch to `monaco-editor/editor/editor.api` + basic-languages later to shrink packaged installer size.
- `npm audit` reported 2 advisories (1 moderate, 1 high) after installing `monaco-editor` 0.58.0; inspect during packaging/security pass.
