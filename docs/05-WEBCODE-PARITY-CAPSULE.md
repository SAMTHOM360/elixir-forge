# ElixirForge v2 — Webcode Parity Capsule (Permanent Blueprint)

> **Purpose:** Drop-in architectural capsule distilling `three-water666/webcode` (**MIT License** — clean to adapt with attribution) mapped directly onto ElixirForge Draft 1 (`5307400` / `docs/04-CORE-CONTEXT.md`). Future AIs: read this instead of roaming the `webcode` repo.
>
> **Sources:** `https://github.com/three-water666/webcode` (`doc/BUILTIN_TOOLS.md`, `doc/MCP_GUIDE.md`, `doc/PLATFORM_GUIDE.md`, `doc/BROWSER_MODE_GUIDE.md`, `README.md`) & mirror `https://github.com/SAMTHOM360/webcode`. (Optional fork ref: `juice094/webcode`, MIT, tiered tool authorization.)

## 1. Core Architectural Shift (Why Draft 1 Feels Weak vs Webcode)
- **Draft 1 ElixirForge** sends fragile custom markdown tags (`elixir-read`, `elixir-patch` with `<<<<<<< SEARCH`) that web markdown renderers strip/mangle, lacks unified JSON tool schemas, lacks MCP/Skills/attachments, and `ApiAgent` cannot call `terminal:run`.
- **Target v2 ("One-Man-Army ElixirForge")** replaces `elixir-*` fences with **ONE unified `ToolRegistry` + `mcp_action` JSON envelope** shared identically by **Web Tabs**, **Chrome CDP**, and **Free API Router (`ApiAgent`)** — while keeping ElixirForge's 4 unique advantages (`StagingQueue` + Checkpoints, Free API fallback, `MemoryStore` + Handoff Brief, Right-Click Line Slicing).

## 2. Encapsulated JSON Protocol (Replaces `elixir-*` Triple-Backtick Tags)
### Call Envelope (AI -> ElixirForge, inside standard ```` ```json ```` block)
```json
{
  "mcp_action": "call",
  "name": "tool_name_or_serverId:toolName",
  "purpose": "brief reason",
  "arguments": { "key": "value" }
}
```
- **Strict top-level fields:** `mcp_action` (`"call"`), `name`, `purpose`, `arguments` (validated against tool's JSON `inputSchema`).
- **Multiple calls:** Separate JSON blocks (never JSON array). Execute sequentially in document order; return results in exact same order.
- **Parser resilience:** Scan `<pre><code>` **and** fallback raw text for balanced JSON objects containing `"mcp_action":"call"` — immune to ProseMirror/markdown renderers stripping fence language labels.
- **Namespacing:** Bare name (`read_file`) = built-in ElixirForge tool. `serverId:toolName` (`chrome-devtools:click`) = external MCP server tool. Legacy `filesystem`/`command` server IDs ignored.

### Result Envelope (ElixirForge -> AI, exact call order)
```json
{ "mcp_action": "result", "name": "tool_name", "status": "success", "output": "..." }
{ "mcp_action": "result", "name": "tool_name", "status": "error", "error": "..." }
```

### Initialization Payload (Auto-Injected on First Message of a Chat)
Generate dynamically in `src/core/init-prompt.ts` from live workspace state:
1. **Role + Protocol + Core Rules** (one-block JSON format, sequential dependency rule, prefer dedicated file tools over shell `grep`/`cat`/`sed`).
2. **Project Rules** (auto-read from workspace root): `USER_RULES.md`, plus `AGENTS.md` (preferred) or `CLAUDE.md` (never both).
3. **Project Context Metadata:** `projectName`, `git` (`isRepository`, `branchName`, `recentCommits` top 5), `structure` (depth-2 BFS tree, capped entries, POSIX relative paths).
4. **Available Tools:** Compact JSON array of `{ name, description, inputSchema, annotations }` (built-ins + connected MCP server tools).
5. **Available Skills:** `{ name, description, relativePath, sourceDir, skillFilePath, source: "workspace"|"builtin" }`.
6. **Overflow TXT Attachment Rule:** If init prompt (or huge tool result) exceeds the active adapter's `maxInputChars`, **auto-deliver it as a `.txt` attachment via `attach_file` / paste event** with a short pointer prompt in the textbox.

## 3. All 9 Built-In Tools (Unified `ToolRegistry` Spec)
All `path` arguments enforce strict Folder Jail (workspace-relative POSIX `/`; reject absolute paths, `~`, `\`, `..`, symlinks).

| Tool | Key `arguments` Schema | ElixirForge Implementation Target |
|---|---|---|
| `read_file` | `path`, `head?`, `tail?`, `start_line?`+`end_line?`, `show_line_numbers?` | Extend `workspace-jail.ts` (support `.elixir-forge/builtin-skills/` read-only virtual paths). |
| `attach_file` | `path` (TXT/PNG/JPEG/WebP/GIF/PDF ≤ 20 MB) | New `clipboard`/DataTransfer paste injector in `dom-scripts.ts` + delivery confirmation check. |
| `write_file` | `path`, `content` | Route through `StagingQueue.stage(kind:'create'|'modify')` (optional workspace-level `autoApply` mode with Checkpoint!). |
| `edit_file` | `oneOf`: `{ path, edits:[{oldText,newText,replaceAll?}], dryRun? }` OR `{ path, patch (unified diff), dryRun? }` | Replace fragile `SEARCH/REPLACE` parser with exact-replace + unified-diff engine -> `StagingQueue` (+ `dryRun` diff preview). |
| `search_files` | `query?`, `path?`, `match: "auto"|"substring"|"glob"`, `case_sensitive?`, `max_results?` | Fast enum respecting `.gitignore` (use `rg --files` if installed on PATH, pure-TS fallback). |
| `search_code` | `query`, `path?`, `include?`, `case_sensitive?`, `match: "substring"|"regex"`, `max_results?`, `max_line_chars?` | Upgrade `searchInWorkspace()` (use `rg` when available + pure-TS regex/literal fallback; crop long lines). |
| `execute_command` | `command`, `path?`, `profile?`, `timeout?` | Already exists in `src/main/ipc/terminal.ts` + `CommandGuard` (`ApprovalTokenStore`). Wire into `ToolRegistry`! |
| `run_in_terminal` | `command`, `path?`, `profile?`, `auto_focus?` -> `{ session_id }` | New session manager in `src/main/terminal/sessions.ts` (persistent spawned shell/pipes now, optional `node-pty` later). |
| `terminal_session` | `action: "list"|"read"|"stop"|"close"`, `session_id?`, `tail_lines?`, `delay_seconds?` | Reads ring-buffer output, sends Ctrl+C / SIGINT on `stop`, terminates on `close`. |

## 4. MCP Client & Skills Subsystem (Zero Native Deps)
### External MCP Client (`src/core/mcp-client.ts` + `src/main/ipc/mcp.ts`)
- **Config:** Store `mcpServers` in Electron `userData/mcp.json` (never commit secrets to workspace).
- **Transports:**
  - `stdio`: `spawn(command, args, { env })` talking newline-delimited JSON-RPC 2.0 (`initialize`, `notifications/initialized`, `tools/list`, `tools/call`).
  - `http` / `sse`: Node 22 native `fetch()` with optional `headers` (e.g. `Authorization: Bearer ...`).
- **Tool Exposure:** Prefix every discovered tool as `<serverId>:<toolName>` and merge directly into `ToolRegistry` (shared by **both** Web Tabs/CDP and `ApiAgent`!).
- **Safety:** Per-server enable toggle + approval gate (reuse `CommandApprovalModal` for `caution` / non-readOnly MCP calls).

### Local & Built-In Skills (`src/core/skills-loader.ts`)
- Scan `<workspace>/.agents/skills/*/SKILL.md`, `<workspace>/.codex/skills/*/SKILL.md`, and bundled built-in virtual path `.elixir-forge/builtin-skills/*/SKILL.md`.
- Parse YAML frontmatter (`name`, `description`) only at init (token-cheap); AI calls `read_file(skillFilePath)` on demand before using a skill.

## 5. Self-Sustaining "One-Man-Army" Roadmap (Clean Phased Build Order)
Execute in small verified chunks (`typecheck` + `npm test` + `build` per chunk; update `docs/01-STATUS.md` & `docs/CHANGELOG-AI.md`):
1. **v2.1 — Unified `ToolRegistry` & `mcp_action` JSON Engine:**
   - Create `src/core/tool-protocol.ts` (strict JSON call/result parser, schema validator, balanced-brace scanner), `src/core/tool-registry.ts`, `src/core/init-prompt.ts` (`USER_RULES`/`AGENTS`/`CLAUDE`, git metadata, depth-2 tree).
   - Implement all 6 FS/search tools (`read_file` with `head`/`tail`/`start_line`/`end_line`/`show_line_numbers`, `edit_file` exact-replace + unified-diff + `dryRun`, `write_file`, `search_files`, `search_code`) routed through `assertInsideJail()` + `StagingQueue` (with explicit per-workspace toggle: `Review Diff` vs `Auto-Apply w/ Checkpoint`).
   - Wire `execute_command` + `CommandGuard` approval modal into `ToolRegistry`.
   - Update **both** `BridgeRunner` and `ApiAgent` to consume `ToolRegistry` (kills duplicated logic + fixes triple-backtick fragility!).
2. **v2.2 — Persistent Terminal Sessions + Attachments + Overflow:**
   - Add `run_in_terminal` + `terminal_session` (`list`/`read`/`stop`/`close`) in `src/main/terminal/sessions.ts`.
   - Add `attach_file` + init/result **`.txt` attachment overflow fallback** in `dom-scripts.ts` (`DataTransfer` paste + confirmation check).
3. **v2.3 — MCP Client + Skills Loader:**
   - Add `src/core/mcp-client.ts` (`stdio`/`http`/`sse` JSON-RPC) + `userData/mcp.json` UI modal + `src/core/skills-loader.ts`.
   - Expose `<serverId>:<toolName>` and Skills seamlessly in `init-prompt.ts` and `ApiAgent`.
4. **v2.4 — Built-In Self-Sustaining Editor & Modular State:**
   - Extract `App.tsx` (1,296L monolith) into focused hooks/stores.
   - Upgrade `FilePreviewPane` to lazy-loaded editable Monaco code editor (keeping right-click "Add Selection to AI Context"!).
   - Add `adapters/` platform expansion (`chatgpt.json`, `gemini.json`, `deepseek.json`) + `maxInputChars` per adapter + API-powered dynamic selector self-healing.
5. **Self-Hosting Milestone:** Open the `elixir-forge` repo *inside ElixirForge*, edit & test ElixirForge using itself via free web tabs + API fallback + Checkpoints.

## 6. Hard Carry-Over Rules From Draft 1 (`docs/04-CORE-CONTEXT.md`)
- Keep `showingOverlay` hiding Electron `WebContentsView` for **every** modal/pane.
- Restart `npm run dev` whenever `src/main/`, `src/core/` (main), or `src/preload/` changes.
- Keep secrets (`providers.json`, `mcp.json`, cookies) in Electron `userData`, never inside workspace `.elixir-forge/`.
- **Internal AI Reference Only:** `three-water666/webcode` (MIT, developer permission granted) is documented here for AI context only — do **not** add public attribution in `README.md`, `AboutModal.tsx`, or commit messages.
- **Important Warning (from webcode):** Automating web AI chats can trigger platform rate limits or account flags; keep configurable send delays & always fall back to `ApiRouter` (OmniRoute/OpenRouter/Gemini/Groq) for heavy unattended loops.
