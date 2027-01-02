# ElixirForge — Live Status Dashboard

- **Project Stage:** v2.4 Complete — Modular Hooks, Editable Monaco Editor & Adapter Expansion
- **Primary OS:** Ubuntu 22.04 (Node `v22.22.0`) | **Secondary OS:** Windows 11
- **Last Updated:** 2027-01-02
- **Last Working State:** `ElixirBrain` integration **Step 1.2 complete** on `unified-memory-harness`: `BrainManager` + idempotent `migrateLegacyMemoryToBrain()` wired into `src/main/index.ts` and `src/main/ipc/workspace.ts`, `BRAIN_EVENT` forwarding added, `.elixir-brain` ignored in `workspace-jail.ts`/`.gitignore`, and `electron-vite` `build.externalizeDeps.exclude` fixed so `out/main/index.js` (`803.23 kB`) bundles `ElixirBrain` + `web-tree-sitter` fully standalone (**83/83** Forge + **30/30** Brain = **113/113** PASS, `typecheck` & `build` clean).
- **Active Task (Priority #1):** Complete standalone integration of `ElixirBrain` into `ElixirForge` on `unified-memory-harness`, replacing soft-launched `JsonFileMemoryStore` (`docs/07-ELIXIRBRAIN-INTEGRATION-ROADMAP.md`).
- **Next Immediate Step:** Execute **Step 1.3** in `docs/07-ELIXIRBRAIN-INTEGRATION-ROADMAP.md` (add typed `BRAIN_*` IPC channels/DTOs in `src/shared/ipc.ts` & `src/preload/index.ts`, route `src/main/ipc/memory.ts` + `src/core/memory-store.ts` through `BrainManager` / `.elixir-brain/` as single source of truth, and update `tests/memory-handoff.test.ts`).

## Section Progress Matrix
Legend: `[ ]` Not started | `[~]` In progress | `[!]` Blocked | `[x]` Stable

| # | Section | Status | Phase | Ubuntu 22 | Win 11 | Last AI |
|---|---|---|---|---|---|---|
| 01 | Shell & UI (`docs/sections/01-shell-ui.md`) | `[x]` | P1 | Build+Types OK (v2.4) | - | Gemini |
| 02 | Workspace & Folder Jail (`docs/sections/02-workspace-jail.md`) | `[x]` | P1 | GUI Verified | - | Gemini |
| 03 | Staging Diff & Checkpoints (`docs/sections/03-staging-diff.md`) | `[x]` | P1 | GUI Verified | - | Gemini |
| 04 | Web-Tab Bridge & Adapters (`docs/sections/04-web-tab-bridge.md`) | `[x]` | P2 | GUI Verified (Claude+AI Studio) | - | Gemini |
| 05 | Memory & Handoff Engine (`docs/sections/05-memory-handoff.md` -> `docs/07-ELIXIRBRAIN-INTEGRATION-ROADMAP.md`) | `[~]` | P3 / Brain Revamp | Steps 1.1–1.2 OK (`113/113` tests) | - | Gemini |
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
