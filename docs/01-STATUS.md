# ElixirForge — Live Status Dashboard

- **Project Stage:** v2 Webcode Parity — External MCP Client & Skills Loader Complete
- **Primary OS:** Ubuntu 22.04 (Node `v22.22.0`) | **Secondary OS:** Windows 11
- **Last Updated:** 2026-12-26
- **Last Working State:** v2.3 Complete (`typecheck` PASS, `npm test` 52/52 PASS across 28 suites, `build` clean). Added zero-dep `McpClientManager` (`src/core/mcp-client.ts` supporting `stdio`, `http`, `sse` JSON-RPC 2.0 + `<serverId>:<toolName>` registration + approval gating), `src/main/ipc/mcp.ts` (`userData/mcp.json` mode `0o600`), `src/core/skills-loader.ts` (`.agents/skills`, `.codex/skills`, and read-only `.elixir-forge/builtin-skills`), and `McpModal.tsx` (wired into header + `showingOverlay`).
- **Active Task:** Build v2.4 (modular state hooks, editable Monaco editor, adapter expansion).
- **Next Immediate Step:** Extract `src/renderer/src/App.tsx` state into focused hooks, upgrade `FilePreviewPane.tsx` to lazy-loaded editable Monaco editor, and add `chatgpt.json` / `gemini.json` / `deepseek.json` adapters.

## Section Progress Matrix
Legend: `[ ]` Not started | `[~]` In progress | `[!]` Blocked | `[x]` Stable

| # | Section | Status | Phase | Ubuntu 22 | Win 11 | Last AI |
|---|---|---|---|---|---|---|
| 01 | Shell & UI (`docs/sections/01-shell-ui.md`) | `[~]` | P1 | GUI Verified | - | Gemini |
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
