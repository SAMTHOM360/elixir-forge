# AGENTS.md — Mandatory Protocol for Every AI Working on ElixirForge

> Follow this strictly whether you are Claude Web, Google AI Studio, Gemini, Qwen, GLM, DeepSeek, Cline, or `webcode`.

## 1. Read Before You Write (Token-Efficient Order)
1. `docs/00-VISION.md` (on first task or any architectural choice)
2. `docs/04-CORE-CONTEXT.md` (complete factual map of Draft 1 codebase, data flows, & invariants)
   - For **v2 webcode-parity** work (`mcp_action` JSON protocol, 9 tools, MCP client, Skills, overflow attachments): also read `docs/05-WEBCODE-PARITY-CAPSULE.md`.
3. `docs/01-STATUS.md` (current phase, active task, blockers)
4. Top 40 lines of `docs/CHANGELOG-AI.md` (latest handoff from the previous AI)
5. Only the active `docs/sections/<xx-name>.md` file(s)
6. `docs/03-DEPENDENCIES.md` (BEFORE modifying any shared type, IPC channel, adapter schema, or storage format)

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
