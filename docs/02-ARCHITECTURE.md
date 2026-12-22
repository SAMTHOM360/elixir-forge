# ElixirForge — System Architecture

## High-Level Layout

```text
+-------------------------------------------------------------------------+
|                       ELIXIRFORGE (Electron App)                        |
+------------------+-----------------------------+------------------------+
| LEFT PANEL       | CENTER PANEL                | RIGHT PANEL            |
| - Folder Jail    | - Isolated Web-AI Tabs      | - Monaco DiffEditor    |
| - File Tree      |   [AI Studio] [Claude #1]   |   (Pre-change review)  |
| - Context Picker |   [Claude #2] [Qwen] [GLM]  | - Accept/Reject/Hunk   |
| - Task Memory    |   [+ Custom Site URL]       | - Checkpoints/Rollback |
| - Handoff Bar    | - OR Native API Agent Chat  | - Cmd Safety Approvals |
+------------------+-----------------------------+------------------------+
| CORE ORCHESTRATION LAYER (src/core + src/main)                          |
| - Workspace Jail (POSIX-normalized paths, symlink check, LF/CRLF keep)  |
| - Staging Diff Queue (AI edits NEVER overwrite disk directly)           |
| - MemoryStore (JSON/JSONL in P1-P3 -> optional SQLite later)            |
| - Dual AI Rails:                                                        |
|     [Rail A] Web-Tab Bridge (adapters/*.json + Chrome CDP attach)       |
|     [Rail B] Free API Router (OpenAI-compat / OmniRoute fallback)       |
| - Terminal (xterm.js + node-pty) + Catastrophic Command Guard           |
+-------------------------------------------------------------------------+
```

## Directory Responsibilities
- `src/main/` — Electron lifecycle, window/pane management, `WebContentsView` tab isolation (`persist:<profileId>`), IPC handlers, file/git/PTY bridges.
- `src/preload/` — Minimal, typed `contextBridge` API exposed as `window.elixir`. Zero raw `ipcRenderer` leaks.
- `src/core/` — Pure, framework-agnostic TypeScript modules (unit-testable without Electron): path jail, line-ending preservation, structured block parser, staging queue, checkpoint manager, handoff brief generator, command guard.
- `src/shared/` — Shared TypeScript DTOs, IPC channel constants, adapter schema types, error types.
- `src/renderer/` — React + TypeScript + Vite + Tailwind UI. Lazy-loads Monaco and secondary panels.
- `adapters/` — Editable JSON definitions for web-AI sites (URL, selectors, streaming heuristics, limit keywords).
- `tests/` — Fast Node/Vitest unit tests targeting `src/core/`.

## Data Flow: Proposing & Applying Code Changes
1. User opens a project folder -> `02-workspace-jail` locks all FS access to that root.
2. User picks files/context and sends a prompt via **Rail A (Web Tab)** or **Rail B (Free API)**.
3. Response enters the structured parser (`read` / `search` / `edit` blocks or native tool call).
   - `read` / `search` execute read-only inside Folder Jail and queue follow-up context.
   - `edit` (create/modify/delete) pushes a `PendingEdit` into **`03-staging-diff`** — **never** directly to disk.
4. `01-shell-ui` highlights pending files and opens Monaco `<DiffEditor />` side-by-side.
5. User clicks **Accept File**, **Accept All**, or **Reject**.
6. Before writing accepted edits, `03-staging-diff` creates a lightweight snapshot checkpoint so rollback is always one click.
7. `05-memory-handoff` records files touched, goal status, and last result outside every chat tab.

## Security Boundaries
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` on renderer windows.
- Embedded web-AI tabs run in separate `persist:<accountId>` session partitions with NO access to `window.elixir` or local Node APIs.
- Every workspace path passes `assertInsideJail()` after resolving real paths (blocking `..` and symlink escapes).
- Destructive shell commands are blocked until the user explicitly approves them in the UI.

## Performance Targets
- Cold start to usable shell (without waking Monaco or AI tabs): **< 2.0s**
- Idle web-AI tabs: hibernatable via timeout or manual toggle
- Renderer bundle: split Monaco Diff into an async chunk
