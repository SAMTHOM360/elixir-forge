# Section 04 — Web-Tab Bridge & Site Adapters

- **Status:** `[~]` In progress (Chunk 2.1 adapter loader + block parser + tests done; Chunk 2.2 WebContentsView tabs next)
- **Phase:** P2
- **Files Owned:** `src/main/tabs/**`, `src/core/block-parser.ts`, `src/core/adapter-loader.ts`, `adapters/*.json`
- **Depends On:** `02-workspace-jail`, `03-staging-diff`, `src/shared/`
- **Exposes:** `SiteAdapter` schema, `TabState`, structured `read`/`search`/`edit` block parser, isolated session tabs, Chrome CDP bridge

## Purpose
Drive free logged-in web AI sites (AI Studio, Claude #1/#2, Qwen, GLM, and user-added custom URLs) using isolated Chromium partitions OR real Chrome CDP attach.

## Checklist
- [ ] `WebContentsView` tab manager with isolated `persist:<profileId>` partitions (multi-account support!)
- [ ] Tab hibernation/wake control to save RAM
- [x] Editable `adapters/*.json` schema loader + validation (`src/core/adapter-loader.ts`)
- [x] Starter adapters: `ai-studio`, `claude`, `qwen`, `glm`, `_template` (validated via tests)
- [ ] In-app custom site wizard (add any URL + tweak selectors without rebuild)
- [x] Structured response block parser (`elixir-read`, `elixir-search`, `elixir-write`, `elixir-patch` SEARCH/REPLACE)
- [ ] Inject prompt / detect streaming end / extract response loop (manual Run + optional Auto)
- [ ] Real Chrome CDP attach mode (`--remote-debugging-port`) for sites blocking embedded sign-in (e.g., Google)
- [x] Unit tests for `block-parser` and `adapter-loader` (`tests/web-tab-core.test.ts`)

## Open Issues / Notes
- Verify Google sign-in behavior inside Electron on Ubuntu 22; Chrome CDP attach is the guaranteed fallback.

## Verification
- Chunk 2.1: `npm test` 17/17 passed on Ubuntu 22.04. Live multi-tab browser test comes in Chunks 2.2–2.3.
