# Section 04 — Web-Tab Bridge & Site Adapters

- **Status:** `[ ]` Not started
- **Phase:** P2
- **Files Owned:** `src/main/tabs/**`, `src/core/block-parser.ts`, `src/core/adapter-loader.ts`, `adapters/*.json`
- **Depends On:** `02-workspace-jail`, `03-staging-diff`, `src/shared/`
- **Exposes:** `SiteAdapter` schema, `TabState`, structured `read`/`search`/`edit` block parser, isolated session tabs, Chrome CDP bridge

## Purpose
Drive free logged-in web AI sites (AI Studio, Claude #1/#2, Qwen, GLM, and user-added custom URLs) using isolated Chromium partitions OR real Chrome CDP attach.

## Checklist
- [ ] `WebContentsView` tab manager with isolated `persist:<profileId>` partitions (multi-account support!)
- [ ] Tab hibernation/wake control to save RAM
- [ ] Editable `adapters/*.json` schema loader + validation
- [ ] Starter adapters: `ai-studio`, `claude`, `qwen`, `glm`, `_template`
- [ ] In-app custom site wizard (add any URL + tweak selectors without rebuild)
- [ ] Structured response block parser (`read`, `search`, `edit` search/replace & full-file)
- [ ] Inject prompt / detect streaming end / extract response loop (manual Run + optional Auto)
- [ ] Real Chrome CDP attach mode (`--remote-debugging-port`) for sites blocking embedded sign-in (e.g., Google)
- [ ] Unit tests for `block-parser` and `adapter-loader`

## Open Issues / Notes
- Verify Google sign-in behavior inside Electron on Ubuntu 22; Chrome CDP attach is the guaranteed fallback.

## Verification
- Send context -> parse response -> stage diff -> review in Monaco on at least 2 free web tabs.
