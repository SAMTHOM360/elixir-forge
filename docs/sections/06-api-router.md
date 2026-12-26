# Section 06 — Free API Router & Hybrid Optimizer

- **Status:** `[x]` Draft 1 complete (Chunks 4.1 & 4.2: router, fallback chain, SSE streaming agent, Staging Diff + Shared Memory loop, and ApiChatPane)
- **Phase:** P4
- **Files Owned:** `src/core/api-router.ts`, `src/core/api-agent.ts`, `src/main/ipc/providers.ts`, `src/renderer/src/components/ProvidersModal.tsx`, `src/renderer/src/components/ApiChatPane.tsx`
- **Depends On:** `02-workspace-jail`, `03-staging-diff`, `05-memory-handoff`, `07-terminal-safety`
- **Exposes:** `ProviderConfig`, `CompletionRequest`, ordered fallback chain, hybrid optimizer helpers

## Purpose
Bind free-tier API keys (Gemini API, OpenRouter, Groq, Cloudflare, GLM, or local `OmniRoute` endpoint) as BOTH an **automatic fallback rail** when web tabs hit limits AND an **optimizer helper** (compress logs, summarize files, build tighter handoff briefs for web tabs).

## Checklist
- [x] OpenAI-compatible provider config manager (`userData/providers.json` + Electron `safeStorage`, excluded from Git)
- [x] Ordered fallback chain on `429` / quota / timeout / `5xx` errors (`ApiRouter.complete`)
- [x] Native `OmniRoute` (`http://localhost:20128/v1`) + Gemini / OpenRouter / Groq / GLM / Custom presets
- [x] Streaming chat panel sharing `03-staging-diff` & `05-memory-handoff` (`ApiChatPane.tsx` + `API Chat` tab + Handoff target)
- [x] Tool-calling loop (`mcp_action` JSON protocol with `ToolRegistry` in `api-agent.ts`: `read_file`, `search_files`, `search_code`, `edit_file`, `write_file`, guarded `execute_command` via `CommandGuard`, and dual `stage` vs `auto-apply-checkpoint` modes)
- [x] Helper tasks: compress terminal errors (`compressErrorLog`), tighten Handoff Briefs (`compressHandoffBrief` + `Tighten (API)` in `HandoffModal`)
- [x] Per-provider usage/quota counter (`requests`, `rateLimits`, `totalTokens`)

## Open Issues / Notes
- Never persist API keys inside workspace `.elixir-forge/` — use Electron `safeStorage` or app userData.

## Verification
- `npm run typecheck` ✅ | `npm test` (31/31 pass incl. `tests/api-router.test.ts` & `tests/api-agent.test.ts`) ✅ | `npm run build` ✅
