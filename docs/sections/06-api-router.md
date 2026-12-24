# Section 06 — Free API Router & Hybrid Optimizer

- **Status:** `[~]` In progress (Chunk 4.1 core router, safeStorage config, fallback chain, OmniRoute preset, brief compression, and ProvidersModal done; Chunk 4.2 agent chat/tool loop next)
- **Phase:** P4
- **Files Owned:** `src/core/api-router.ts`, `src/core/api-agent.ts`, `src/main/ipc/providers.ts`, `src/renderer/src/components/ProvidersModal.tsx`
- **Depends On:** `02-workspace-jail`, `03-staging-diff`, `05-memory-handoff`, `07-terminal-safety`
- **Exposes:** `ProviderConfig`, `CompletionRequest`, ordered fallback chain, hybrid optimizer helpers

## Purpose
Bind free-tier API keys (Gemini API, OpenRouter, Groq, Cloudflare, GLM, or local `OmniRoute` endpoint) as BOTH an **automatic fallback rail** when web tabs hit limits AND an **optimizer helper** (compress logs, summarize files, build tighter handoff briefs for web tabs).

## Checklist
- [x] OpenAI-compatible provider config manager (`userData/providers.json` + Electron `safeStorage`, excluded from Git)
- [x] Ordered fallback chain on `429` / quota / timeout / `5xx` errors (`ApiRouter.complete`)
- [x] Native `OmniRoute` (`http://localhost:20128/v1`) + Gemini / OpenRouter / Groq / GLM / Custom presets
- [ ] Streaming chat panel sharing `03-staging-diff` & `05-memory-handoff` (Chunk 4.2)
- [ ] Tool-calling loop (`read_file`, `search`, `stage_edit`, guarded `run_command`) (Chunk 4.2)
- [x] Helper tasks: compress terminal errors (`compressErrorLog`), tighten Handoff Briefs (`compressHandoffBrief` + `Tighten (API)` in `HandoffModal`)
- [x] Per-provider usage/quota counter (`requests`, `rateLimits`, `totalTokens`)

## Open Issues / Notes
- Never persist API keys inside workspace `.elixir-forge/` — use Electron `safeStorage` or app userData.

## Verification
- `npm run typecheck` ✅ | `npm test` (29/29 pass incl. `tests/api-router.test.ts` verifying mock `429`, `401`, network fallback, OmniRoute URL, and brief compression) ✅ | `npm run build` ✅
