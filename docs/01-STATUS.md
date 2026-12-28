# ElixirForge — Live Status Dashboard

- **Project Stage:** v2.4 Complete — Modular Hooks, Editable Monaco Editor & Adapter Expansion
- **Primary OS:** Ubuntu 22.04 (Node `v22.22.0`) | **Secondary OS:** Windows 11
- **Last Updated:** 2026-12-28
- **Last Working State:** v3 Milestone 2B Infrastructure Checkpointed on `exp/native-ua-google-login` (`typecheck` PASS, `npm test` 61/61 PASS across 29 suites, `build` clean). Added `src/core/ghost-cdp.ts`, CDP WebSocket helpers in `cdp-bridge.ts`, `GhostCdpManager` (`--headless=new`, `Chrome Login` + `Resume Ghost` session cookie handoff, `HeadlessChrome` UA override, `before-quit` cleanup), silent Playground routing in `BridgeRunner`, `ghost:*` IPC/preload bridge, UI controls/banners, and `tests/ghost-cdp.test.ts`. Live smoke test confirmed cookie sync + prompt injection + capture work, while Google AI Studio still returns `[7, Permission denied]` under `--headless=new` (`--ozone-platform=headless --use-gl=disabled`).
- **Active Task:** v3 Unified Chat & Theme Roadmap (`docs/06-V3-UNIFIED-CHAT-ROADMAP.md`, branch `exp/native-ua-google-login`).
- **Next Immediate Step:** Resolve `--headless=new` BotGuard `[7]` (test SwiftShader WebGL in `--headless=new` or pivot Ghost Chrome to non-headless Xvfb / hidden-window Chrome) to finish Milestone 2B, then proceed to `2C`.

## Section Progress Matrix
Legend: `[ ]` Not started | `[~]` In progress | `[!]` Blocked | `[x]` Stable

| # | Section | Status | Phase | Ubuntu 22 | Win 11 | Last AI |
|---|---|---|---|---|---|---|
| 01 | Shell & UI (`docs/sections/01-shell-ui.md`) | `[x]` | P1 | Build+Types OK (v2.4) | - | Gemini |
| 02 | Workspace & Folder Jail (`docs/sections/02-workspace-jail.md`) | `[x]` | P1 | GUI Verified | - | Gemini |
| 03 | Staging Diff & Checkpoints (`docs/sections/03-staging-diff.md`) | `[x]` | P1 | GUI Verified | - | Gemini |
| 04 | Web-Tab Bridge & Adapters (`docs/sections/04-web-tab-bridge.md`) | `[x]` | P2 | GUI Verified (Claude+AI Studio) | - | Gemini |
| 05 | Memory & Handoff Engine (`docs/sections/05-memory-handoff.md`) | `[x]` | P3 | Smoke Tested + API Hook OK | - | Gemini |
| 06 | Free API Router & Hybrid (`docs/sections/06-api-router.md`) | `[x]` | P4 | Tests+Build OK (4.1+4.2) | - | Gemini |
| 07 | Terminal & Safety Guard (`docs/sections/07-terminal-safety.md`) | `[x]` | P1/P4 | Tests+Build OK | - | Gemini |
| 08 | Packaging & CI (`docs/sections/08-packaging-ci.md`) | `[~]` | P2/P4 | Config+CI Ready | Config+CI Ready | Gemini |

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
