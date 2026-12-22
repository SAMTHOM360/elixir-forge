# Section 06 — Free API Router & Hybrid Optimizer

- **Status:** `[ ]` Not started
- **Phase:** P4
- **Files Owned:** `src/core/api-router.ts`, `src/core/api-agent.ts`, `src/main/ipc/providers.ts`
- **Depends On:** `02-workspace-jail`, `03-staging-diff`, `05-memory-handoff`, `07-terminal-safety`
- **Exposes:** `ProviderConfig`, `CompletionRequest`, ordered fallback chain, hybrid optimizer helpers

## Purpose
Bind free-tier API keys (Gemini API, OpenRouter, Groq, Cloudflare, GLM, or local `OmniRoute` endpoint) as BOTH an **automatic fallback rail** when web tabs hit limits AND an **optimizer helper** (compress logs, summarize files, build tighter handoff briefs for web tabs).

## Checklist
- [ ] OpenAI-compatible provider config manager (API keys stored locally, excluded from Git)
- [ ] Ordered fallback chain on `429` / quota / timeout errors
- [ ] Native `OmniRoute` (`http://localhost:20128/v1`) preset
- [ ] Streaming chat panel sharing `03-staging-diff` & `05-memory-handoff`
- [ ] Tool-calling loop (`read_file`, `search`, `stage_edit`, guarded `run_command`)
- [ ] Helper tasks: compress terminal errors, summarize large files, tighten Handoff Briefs
- [ ] Optional per-provider usage/quota counter

## Open Issues / Notes
- Never persist API keys inside workspace `.elixir-forge/` — use Electron `safeStorage` or app userData.

## Verification
- Mock `429` on Provider #1 cleanly falls back to Provider #2 without losing task context.
