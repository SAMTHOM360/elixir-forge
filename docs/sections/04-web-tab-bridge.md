# Section 04 — Web-Tab Bridge & Site Adapters

- **Status:** `[x]` Phase 2 wrapped (Draft 1 baseline; full cross-site polish queued post-Draft-1)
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
- [x] Starter adapters: `ai-studio`, `chatgpt`, `claude`, `deepseek`, `gemini`, `glm`, `qwen`, `_template` with tuned `maxInputChars` (validated via tests)
- [x] v2.4 Selector self-healing helper `ApiRouter.suggestHealedSelector()` & `parseHealedSelectorJson()` (unit-tested; ready for explicit repair UI/hook)
- [x] In-app custom site wizard (`NewTabModal.tsx`: add multi-account tabs or custom URL + selectors)
- [x] Structured response block parser (`elixir-read`, `elixir-search`, `elixir-write`, `elixir-patch` SEARCH/REPLACE)
- [x] v2.1 `mcp_action` JSON protocol engine + `ToolRegistry` (`BridgeRunner.processTextIntoWorkspace()` + `buildInitPrompt()`)
- [x] v2.2 `attach_file` (TXT/PNG/JPEG/WebP/GIF/PDF <=20 MB via `DataTransfer` paste/drop/`<input type="file">`) & `.txt` overflow fallback (`overflow-init.txt` / `overflow-result.txt`)
- [x] v2.3 `BridgeRunner` injects discovered Skills into init prompts and gates non-read-only external MCP calls via `CommandApprovalModal`
- [x] Inject prompt / detect streaming end / extract response loop (`BridgeRunner`, `dom-scripts.ts`, `BridgeComposer` + Paste Clipboard fallback)
- [x] Real Chrome CDP attach mode (`--remote-debugging-port=9222`, `cdp-bridge.ts` + `CdpAttachModal`) for AI Studio / Google login
- [x] Unit tests for `block-parser` and `adapter-loader` (`tests/web-tab-core.test.ts`)

## Open Issues / Notes
- Live-verified on Ubuntu 22.04 for **Claude Web** and **Google AI Studio (Chrome CDP)** including auto-navigation from `/welcome` or `/apps` to `/prompts/new_chat`, exact `Run` button click, and Auto-Capture/Auto-Reply.
- **Deferred to Draft-1 polish pass:** live-verify **Qwen** and **GLM** DOM selectors, optional jailed auto-accept mode (through Staging Diff), and future Phase 4 dynamic adapter healing.

## Verification
- `npm run typecheck` ✅ | `npm test` (53/53) ✅ | `npm run build` ✅ | Ubuntu 22 GUI live-verified (Claude + AI Studio CDP; v2.2 attachment/overflow, v2.3 MCP/Skills, & v2.4 adapters/selector-heal unit-tested).
