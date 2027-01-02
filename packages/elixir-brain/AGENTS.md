# AGENTS.md — Mandatory Protocol for Every AI Working on ElixirBrain

> Read this first. Whether you are Claude, Gemini, DeepSeek, ChatGPT, Codex, or `webcode`, follow every rule here strictly so handoffs across AI quota limits remain seamless and 100% hallucination-free.

## 1. Anti-Hallucination & Ground-Truth Protocol (Non-Negotiable)
- **NEVER guess or invent** file paths, symbol names, function signatures, test outputs, or runtime behavior. Always verify directly using workspace read/search/test tools.
- **Report reality honestly:** If a file is missing, a test fails, a tool is unavailable, or a requirement is ambiguous, state it explicitly. Never fabricate passing checks or unverified claims.
- **Distinguish verified facts from assumptions:** Any architectural decision or invariant you introduce or rely on belongs in `docs/ELIXIRBRAIN-MEGA-TRACKER.md` (and in `BiTemporalLedger` once running), never buried only in chat history.
- **Preserve working truth, don't throttle reasoning:** Do not guess blindly to save a tool call, and do not burn quota reading unrelated directories (`node_modules/`, `dist/`, `.cache/`). Use targeted reads (`start_line`/`end_line`) and `search_code`.

## 2. Single-Mega-Task Rule (No Artificial v1/v2 Shortcuts)
- `elixir-brain` is built **0 to Z** under one cohesive tracking document: `docs/ELIXIRBRAIN-MEGA-TRACKER.md`.
- Work in disciplined sequential phases so every module knits cleanly into the next, **without** cutting corners or shipping half-wired "v1/v2" stubs.
- Before ending any session (or when approaching quota limits), update `docs/ELIXIRBRAIN-MEGA-TRACKER.md` with:
  - Exact completed items & file paths
  - Exact verification output (`npm run typecheck && npm test && npm run build`)
  - Exact next unblocked seam so the next AI continues immediately without re-discovering or burning tokens.

## 3. Hard Engineering Rules
- **Pure-TS + WASM Core (Zero UI / Zero Native C++ Addons):**
  - Zero Electron, React, DOM, or browser automation imports inside `elixir-brain`.
  - Zero native C++ addons (`node-gyp`, `better-sqlite3`, etc.). Use Node built-ins + atomic JSON/JSONL + `web-tree-sitter` WASM.
- **Zero `stdout` Pollution:**
  - `ElixirBrain` core and the `stdio` MCP server must NEVER call `console.log` / write diagnostics to `stdout` (that corrupts `stdio` JSON-RPC 2.0 framing). Use typed event callbacks or `stderr` only in CLI/MCP entrypoints.
- **Cross-OS Always:** Primary = **Ubuntu 22.04**, Secondary = **Windows 11** (`Node >= 22`).
  - Never hardcode `/`, `\`, `bash`, or `powershell`.
  - Use `node:path` for OS paths and normalize workspace-relative paths to POSIX `/` internally.
  - Preserve file line endings (`LF` vs `CRLF`) when reading/editing user files; keep repo source files `LF`.
- **Strict Folder Jail:** All workspace file reads/hashes/edits must pass through `src/security/folder-jail.ts` (including symlink realpath checks).
- **Deterministic Bookkeeping = 0 AI Calls:** SHA-256 freshness, AST RepoMap, Task DAG readiness, and typecheck/test gates must never call an LLM.
- **Cross-Vendor Safety:** Never replay one vendor's opaque reasoning tokens (`thoughtSignature`, etc.) to another vendor or incompatible model family.
