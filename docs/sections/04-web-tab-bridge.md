# Section 04 — Web-Tab Bridge & Site Adapters

- **Status:** `[~]` In progress (Chunk 2.2 live isolated WebContentsView tabs + hibernation + custom site modal done; Chunk 2.3 prompt/parse/stage loop & Chrome CDP next)
- **Phase:** P2
- **Files Owned:** `src/main/tabs/**`, `src/core/block-parser.ts`, `src/core/adapter-loader.ts`, `adapters/*.json`
- **Depends On:** `02-workspace-jail`, `03-staging-diff`, `src/shared/`
- **Exposes:** `SiteAdapter` schema, `TabState`, structured `read`/`search`/`edit` block parser, isolated session tabs, Chrome CDP bridge

## Purpose
Drive free logged-in web AI sites (AI Studio, Claude #1/#2, Qwen, GLM, and user-added custom URLs) using isolated Chromium partitions OR real Chrome CDP attach.

## Checklist
- [x] `WebContentsView` tab manager with isolated `persist:<profileId>` partitions (multi-account support!)
- [x] Tab hibernation/wake control to save RAM (plus automatic hiding behind Monaco Diff / File Preview / Modals)
- [x] Editable `adapters/*.json` schema loader + validation (`src/core/adapter-loader.ts`)
- [x] Starter adapters: `ai-studio`, `claude`, `qwen`, `glm`, `_template` (validated via tests)
- [x] In-app custom site wizard (`NewTabModal.tsx`: add multi-account tabs or custom URL + selectors)
- [x] Structured response block parser (`elixir-read`, `elixir-search`, `elixir-write`, `elixir-patch` SEARCH/REPLACE)
- [ ] Inject prompt / detect streaming end / extract response loop (manual Run + optional Auto)
- [ ] Real Chrome CDP attach mode (`--remote-debugging-port`) for sites blocking embedded sign-in (e.g., Google)
- [x] Unit tests for `block-parser` and `adapter-loader` (`tests/web-tab-core.test.ts`)

## Open Issues / Notes
- Verify Google sign-in behavior inside Electron on Ubuntu 22; Chrome CDP attach is the guaranteed fallback.

## Verification
- Chunk 2.2: `typecheck` + `npm test` (17/17) + `build` passed on Ubuntu 22.04. Pending manual GUI smoke test of live tabs.
