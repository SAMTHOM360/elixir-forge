# AGENTS.md — Mandatory Protocol for Every AI Working on ElixirForge

> Follow this strictly whether you are Claude Web, Google AI Studio, Gemini, Qwen, GLM, DeepSeek, Cline, or `webcode`.

## 1. Read Before You Write (Just-in-Time, Like a Human Dev)
- **If the prompt already supplies the current baseline:** skip upfront doc re-reads, start directly on the target files, and patch handoff docs at the end.
- **If starting cold without a baseline:** read `docs/04-CORE-CONTEXT.md`, `docs/01-STATUS.md`, and the top 40 lines of `docs/CHANGELOG-AI.md` (add `docs/00-VISION.md` only for architectural choices, `docs/05-WEBCODE-PARITY-CAPSULE.md` only for parity protocol work, and `docs/03-DEPENDENCIES.md` only before changing a shared type, IPC channel, adapter schema, or storage format).
- **Trace dependencies on demand:** use `search_code` and targeted `start_line`/`end_line` reads to follow real imports/callers as you encounter them rather than bulk-reading whole unrelated files or `node_modules/` speculatively. Never guess a contract or skip a real dependency.
- **Stay on required work:** treat optional/backlog notes as deferred unless explicitly requested.

## 2. Hard Engineering Rules
- **Cross-OS Always:** Primary = **Ubuntu 22.04**, Secondary = **Windows 11**. Never hardcode `/`, `\`, `bash`, or `powershell`. Use `node:path` and normalize workspace-relative paths to POSIX `/` internally. Preserve original file line endings (`LF` vs `CRLF`).
- **Lightweight & Fast:** Lazy-load Monaco and inactive browser views; keep idle AI tabs hibernatable. Justify any heavy dependency in an ADR before adding it.
- **Security & Pre-Change Safety First:** Electron `contextIsolation: true`, `nodeIntegration: false`, strict Folder Jail for all FS access, and NEVER write AI-proposed project edits straight to disk without passing through the **Staging Diff Queue**.
- **$0 Free-Tier Core:** Every core feature MUST work with free web tabs and/or free-tier APIs. No mandatory paid services.
- **No Unrequested Refactors:** Stay scoped to the active section task. Record unrelated issues or ideas under *Backlog / Known Issues* in `docs/01-STATUS.md`.
- **No Silent Selector Hardcoding:** Site URLs, DOM selectors, and rate-limit patterns belong in editable `adapters/*.json` files, not hardcoded in app logic.
- **Respect ADRs:** Never reverse a decision in `docs/decisions/` without adding a superseding ADR.

## 3. Mandatory End-of-Session Handoff (Before Finishing or Before Quota Runs Out)
1. Update the affected `docs/sections/<xx-name>.md` checklist, open issues, and status.
2. If any exported contract, IPC channel, adapter schema, or storage format changed, update `docs/03-DEPENDENCIES.md`.
3. Update `docs/01-STATUS.md` (*Last Updated*, *Last Working State*, *Active Task*, *Next Immediate Step*, and matrix row).
4. Prepend a compact entry at the **TOP** of `docs/CHANGELOG-AI.md` (below the template divider).
5. Explicitly mark verification status: **Ubuntu 22**, **Win 11**, and **Unit Tests / Typecheck**.
