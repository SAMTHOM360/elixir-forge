# ElixirForge v3 — Unified Chat, Themes & Ghost Playground Roadmap

> **How AIs Use This Doc:** Check the **Progress Tracker** below first. Complete **only the next unchecked milestone** (unless told otherwise), check off completed boxes here + update `Current Milestone` & `Last Handoff Note`, verify `npm run typecheck && npm test && npm run build`, and wait for user review before committing.

## Live Progress Tracker
- **Current Milestone:** `[x]` **v3 Roadmap Complete (`1`, `2A`, `2B->Real CDP Rollback`, `2C`)** — ready for live review & commit
- **Overall Sequence:** `[x] 1 (Themes + Menu Bar)` -> `[x] 2A (Unified Chat Window)` -> `[x] 2B (Rolled back Ghost Headless -> Real System Chrome CDP)` -> `[x] 2C (Model, Thinking/Effort & Temperature Controls)`
- **Branch Note:** Experimental branch `exp/native-ua-google-login` holds `init-prompt.ts` 3-backtick fix, native Electron UA, `F12` DevTools shortcut, Milestone 1, Milestone 2A, Real Chrome CDP rollback, and Milestone 2C.
- **Last Handoff Note:** Rolled back Headless Ghost Chrome (`ghost-cdp.ts`, `ghost-cdp-manager.ts`, `GHOST_*` IPC) back to lightweight Real System Chrome CDP (zero idle CPU, full GPU VSync) and completed **Milestone 2C** (`typecheck`, `npm test` 54/54, `build` clean). Added extensible `SiteAdapterControls` (`adapter-loader.ts` + `ai-studio.json`/`claude.json`/`chatgpt.json`), `buildReadEngineControlsScript` / `buildApplyEngineControlsScript` (`dom-scripts.ts`), `ENGINE_CONTROLS_*` IPC + atomic `userData/engine-controls.json` persistence, contextual `Model ▾ / Think / Effort ▾ / Temp / System` controls in `UnifiedChatPane.tsx`, and `ApiAgent` `modelOverride`/`temperature`/`systemPrompt` support.

---

## Milestone 1 — Theme System & VS Code-Style Menu Bar (`[x]` Complete)
Replace hardcoded dark colors (`text-slate-*`, `#0b0e14`, fixed indigo accents) with semantic theme tokens, add a persistent Theme Switcher, and introduce a sleek VS Code–style top menu bar (`File`, `Edit`, `View`, `Terminal`, `Help`).

### Required 4 Themes
1. **`midnight-cobalt` (Midnight Cobalt — Default / Classic ElixirForge):** preserves current deep slate-navy (`#0b0e14` bg, `#10151f` panel, `#161d2b` elevated, `#202a3d` border, indigo/emerald/cyan accents).
2. **`obsidian` (Obsidian — Antigravity Style):** deep neutral black (`#060607` bg, `#0e0e11` panel, `#16161b` elevated, `#242429` border, crisp neutral-white + clean blue accents, zero purple).
3. **`void-oled` (Void OLED — Pure AMOLED):** pure `#000000` primary bg, `#060608` panel, `#0f0f13` elevated, `#1e1e26` hairline borders, high-contrast OLED text & tuned status/highlight colors.
4. **`arctic-frost` (Arctic Frost — Frosted Light):** clean frosted light theme (`#f4f6fb` bg, `#ffffff` / translucent frost panels, `#e9edf5` elevated, `#d4dce8` borders, dark slate text `#0f172a`, adjusted readable contrast for amber/emerald/rose/indigo alerts & badges).

### VS Code–Style Top Menu Bar (`File`, `Edit`, `View`, `Terminal`, `Help`)
Render cleanly in the top header bar (keeping existing `API Router`, `MCP & Skills`, `Handoff`, `Terminal` quick pills on the right) and **ensure any open dropdown menu or `About` modal is included in `showingOverlay`** so `WebContentsView` never overlaps menus:
- **`File`:** Open Folder…, Refresh Workspace, Stage Active Editor (`Ctrl+S`), Close Editor/Diff, Exit
- **`Edit`:** Undo, Redo, Cut, Copy, Paste, Select All (working cleanly across focused inputs/editor)
- **`View`:** **Theme ▸** (`Midnight Cobalt`, `Obsidian`, `Void OLED`, `Arctic Frost` w/ active checkmark), Toggle Web Tab DevTools (`F12`)
- **`Terminal`:** Toggle Terminal Drawer, Focus Terminal Input
- **`Help`:** **About ElixirForge** (opens clean About modal showing app version, Electron/Node/Chromium/platform info, `webcode` MIT attribution, and MIT License)

### Milestone 1 Checklist
- [x] Define full semantic CSS variables in `src/renderer/src/index.css` (`--forge-bg`, `--forge-panel`, `--forge-elevated`, `--forge-border`, `--forge-text`, `--forge-text-muted`, `--forge-accent`, `--forge-accent-soft`, `--forge-success`, `--forge-warn`, `--forge-danger`, `--forge-info`) via `[data-theme="..."]`.
- [x] Sync Monaco editor themes in `src/renderer/src/components/monaco-setup.ts` (`elixir-midnight-cobalt` / `elixir-obsidian` / `elixir-void-oled` / `elixir-arctic-frost`) so `MonacoCodeEditor` and `MonacoDiffPane` follow the active theme.
- [x] Update `WebContentsView` background color (`tabs:set-background`) & core components + `Arctic Frost` light-mode compatibility rules in `index.css` so alerts, badges, diffs, and highlight states remain readable across all 4 themes.
- [x] Build the VS Code–style `File | Edit | View (Theme ▸) | Terminal | Help (About)` menu bar + `AboutModal.tsx`, gating open menus and `AboutModal` in `showingOverlay` and persisting theme selection across restarts.
- [x] Verify `npm run typecheck && npm test && npm run build`.

---

## Milestone 2A — Single Unified Chat Window (`[x]` Complete)
Eliminate the "movie-theater" multi-site webview UX as the primary screen. Give the user **ONE native ElixirForge Unified Chat Screen** (supporting text prompt, context chips, file/image/PDF attachments, streaming/status messages, tool execution cards, and Staging Diff links), backed by a grouped **Providers & Engines Dropdown**.

### Grouped Providers Dropdown Structure
Render in the Unified Chat header/composer bar with 3 clear sections, each having **`+ Add`** and **`Manage`** actions:
1. **`Web-AI`** (`+ Add` | `Manage`)
   - Multi-account isolated web sessions: e.g. `Claude 1`, `Claude 2`, `ChatGPT 1`, `DeepSeek 1`, `Custom XYZ 1`.
2. **`Playgrounds`** (`+ Add` | `Manage`)
   - Developer playgrounds: e.g. `AI Studio 1`, `AI Studio 2`.
   - *Future queued (keep schema/context ready, do NOT build complex scrapers yet):* `Groq Playground`, `HuggingFace Playground`.
3. **`API Providers`** (`+ Add` | `Manage`)
   - Named multi-config endpoints (including multiple configs per platform): e.g. `gemini-419`, `gemini-360b`, `openrouter`, `openrouter-360b`, `omnirouter`.

### Milestone 2A Checklist
- [x] Design unified `ChatEngineTarget` union (`web-ai` | `playground` | `api`) and unified message/attachment display model (`UnifiedChatPane.tsx`).
- [x] Build the grouped **Providers Dropdown** (`Web-AI`, `Playgrounds`, `API Providers` with `+ Add` / `Manage` opening `NewTabModal` / `ProvidersModal` / session manager).
- [x] Support unified composer features: prompt text, workspace context chips, **file/image/PDF attachments** (routing to `attach_file` / `DataTransfer` for web/playground, or text/multimodal payload for API), `Init/Rules`, `Auto-Capture`, and `Auto-Reply`.
- [x] Keep a compact **"Open Login / Live View"** drawer/modal (or optional tab toggle + `F12` DevTools) strictly for one-time sign-in, CAPTCHA solving, or selector inspection—hidden by default so the Unified Chat stays the single primary workspace (`showingOverlay` preserved whenever native views are shown).
- [x] Verify `npm run typecheck && npm test && npm run build`.

---

## Milestone 2B — Scenario A: Ghost Headless Chrome + Cookie Sync (`[x]` Rolled Back to Real Chrome CDP Scenario B)
> **Architectural Pivot:** Headless Ghost Chrome (`--headless=new` + SwiftShader) caused heavy CPU spikes without VSync. Rolled back cleanly to **Real System Chrome CDP** (`launchSystemChromeForCdp` on port `9222` with full GPU acceleration and zero idle CPU).
Solve Google AI Studio's embedded `[7, "The caller does not have permission"]` RPC block *without* leaving an ugly extra Chrome window on the OS taskbar/dock.

### Architecture
1. **Sign-In Inside ElixirForge:** User logs into Google inside ElixirForge's integrated login view (where native Electron UA already passes `accounts.google.com`).
2. **Cookie Sync Bridge:** Main process reads session cookies from the tab's Electron partition (`session.fromPartition(partition).cookies.get(...)`) and pushes them into a managed background Chrome instance via CDP (`Storage.setCookies`).
3. **Ghost Headless Daemon (`--headless=new`):** Launch Chrome with `--headless=new --remote-debugging-port=<port> --user-data-dir=<userData/chrome-ghost-profile>` (zero OS taskbar/dock icon on Ubuntu 22 & Win 11).
4. **Unified Routing:** `BridgeRunner` dispatches prompts, attachments, and `captureAndStage()` over CDP to the ghost Chrome target and streams/updates the Unified Chat screen.

### Milestone 2B Checklist
- [x] Add `GhostCdpManager` in `src/main/tabs/` managing background `--headless=new` Chrome lifecycle, clean shutdown on `before-quit`, and per-account profile isolation.
- [x] Implement Electron partition → CDP `Storage.setCookies` cookie sync helper + "Re-sync / Login" fallback if session expires or triggers verification.
- [x] Wire `Playgrounds` (`AI Studio 1`, `AI Studio 2`, ...) in Unified Chat to run silently via `GhostCdpManager` + `BridgeRunner`.
- [x] Add unit tests for cookie serialization/filtering & ghost target state handling (`tests/ghost-cdp.test.ts` 8/8 PASS; live AI Studio `GenerateContent` verified end-to-end on Ubuntu 22 without `[7, permission denied]` and with zero taskbar icon).
- [x] Verify `npm run typecheck && npm test && npm run build`.

---

## Milestone 2C — Per-Backend Model, Thinking / Effort & Temperature Controls (`[x]` Complete)
Expose native model + reasoning controls directly in the Unified Chat composer bar, adapting dynamically to the selected provider/adapter.

### Observed Live Controls (Reference From Screenshots)
- **Claude (`claude.ai`):**
  - Model selector (`Sonnet 5.6`, `Haiku 5.5`, plus `More models >` e.g. `Sonnet 5.5`, `Sonnet 5`, and Pro/Max items clearly badged if gated).
  - `Effort` selector: `Low`, `Medium` (Recommended), `High`, `Extra`, `Max`.
- **ChatGPT (`chatgpt.com`):**
  - **`Think`** toggle pill in composer (`on` / `off`), plus model selection when available.
- **Google AI Studio (`aistudio.google.com`):**
  - Model selector (e.g. `Gemini 3.5 Flash Lite`, Hydrogen/Helium/etc.), **`Thinking level`** (`Low` / `Medium` / `High`), **`Temperature`**, **`System instructions`**, and tool toggles (e.g. `Grounding with Google Search` on/off).
- **API Providers (`OpenRouter`, `Gemini`, `OmniRoute`, etc.):**
  - Model selector (`listProviderModels` + custom input), **`Temperature`**, and optional reasoning/system prompt controls.
- **Future Placeholders (Context Only):** `Groq Playground`, `HuggingFace Playground` — keep capability schema extensible (`controls` metadata in `SiteAdapter` / provider config) without building them yet.

### Milestone 2C Checklist
- [x] Extend `SiteAdapter` schema (`src/core/adapter-loader.ts`) with optional `controls` descriptors (supported model presets/selectors, `thinkingMode`: `'none' | 'toggle' | 'levels'`, `supportsTemperature`, `supportsSystemPrompt`).
- [x] Add DOM/CDP scripts in `src/core/dom-scripts.ts` to read and apply selected model, `Think` toggle, `Effort` / `Thinking level`, and `Temperature` on supported Web-AI / Playground targets.
- [x] Render compact contextual controls (`Model ▾`, `Think` / `Effort ▾`, `Temp`, `System`) right in the Unified Chat composer bar based on the active target's capabilities.
- [x] Persist per-engine last selected model/thinking/temperature in `userData/engine-controls.json` and add unit tests for schema + control scripts (`tests/dom-scripts.test.ts`).
- [x] Verify `npm run typecheck && npm test && npm run build`.
