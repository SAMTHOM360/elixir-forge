# ElixirForge

> Free-tier-driven standalone AI coding IDE for **Ubuntu 22.04** and **Windows 11** — isolated web-AI tabs, free API fallback, shared handoff memory, and pre-change Monaco diff review.

## Why ElixirForge?

Existing tools each solve only one piece of the puzzle:
- Browser-tab bridges (`webcode`, `MCP SuperAssistant`) lack pre-change side-by-side diff approval and seamless cross-AI handoff memory.
- API agent IDEs (`Cline`, `Roo Code`) require API keys and do not drive free logged-in web AI tabs.
- Remote MCP servers (`fxckmcp`) rely on native MCP connector availability per platform/region.

**ElixirForge** unifies all of them into one lightweight, standalone desktop app with **$0 mandatory cost**.

## Tech Stack
- **Desktop Shell:** Electron 45 (`contextIsolation`, `sandbox`, `WebContentsView` + Chrome CDP attach mode)
- **UI:** React 19 + TypeScript + `electron-vite` + Tailwind CSS v4
- **Diff Review & Safety:** Offline Monaco `<DiffEditor />` + Staging Diff Queue + atomic binary Checkpoints (`Review Diff` & `Auto-Apply w/ Checkpoint` modes)
- **Unified Tool Engine:** `ToolRegistry` + `mcp_action` JSON protocol (9 built-in workspace/terminal/attachment tools + external `stdio`/`http`/`sse` MCP servers + `.agents`/`.codex`/built-in Skills)
- **Storage:** Pure-TS atomic JSON / append-only JSONL behind `MemoryStore` + `userData` secret storage (`safeStorage` for API keys, `0o600` for `mcp.json`)
- **Terminal:** Zero-native-dep `TerminalSessionManager` (2,000-line ring buffer, `SIGINT`/`close` lifecycle) guarded by `CommandGuard` & single-use approval tokens
- **Packaging:** `electron-builder` + GitHub Actions (`.AppImage`/`.deb` for Ubuntu 22.04 & `.exe` for Windows 11)

## Documentation & Multi-AI Sync
This repo is built to stay coherent across multiple AI assistants and sessions:
- [`AGENTS.md`](./AGENTS.md) — Mandatory workflow rules for every AI
- [`docs/00-VISION.md`](./docs/00-VISION.md) — North Star, non-negotiables, and non-goals
- [`docs/01-STATUS.md`](./docs/01-STATUS.md) — Compact live status dashboard
- [`docs/02-ARCHITECTURE.md`](./docs/02-ARCHITECTURE.md) — System design & IPC boundaries
- [`docs/03-DEPENDENCIES.md`](./docs/03-DEPENDENCIES.md) — Cross-section dependency & impact matrix
- [`docs/04-CORE-CONTEXT.md`](./docs/04-CORE-CONTEXT.md) — Codebase X-Ray & non-negotiable invariants
- [`docs/05-WEBCODE-PARITY-CAPSULE.md`](./docs/05-WEBCODE-PARITY-CAPSULE.md) — v2 unified tool protocol, MCP, Skills & roadmap blueprint
- [`docs/CHANGELOG-AI.md`](./docs/CHANGELOG-AI.md) — Append-only AI handoff log (newest first)
- [`docs/sections/`](./docs/sections/) — Section-wise specs and progress checklists
- [`docs/decisions/`](./docs/decisions/) — Architecture Decision Records (ADRs)

## Current Status
**v2.3 Complete** — Unified `ToolRegistry` & `mcp_action` JSON engine (v2.1), persistent terminal sessions + `DataTransfer` attachment/overflow fallback (v2.2), and zero-dep external MCP client + Skills loader (v2.3) are implemented and verified (`npm run typecheck` PASS, `npm test` **52/52** across 28 suites, `npm run build` clean on Ubuntu 22.04). Queued next: **v2.4** (modular renderer hooks, editable Monaco editor, adapter expansion).

## Requirements & Quick Start
- Node.js **22 LTS** (verified: `v22.22.0` on Ubuntu 22.04)
- npm 10+
- Git

```bash
npm install
npm run dev
```

## Attribution
- Unified `mcp_action` JSON tool protocol, 9-tool schema design, MCP client patterns, Skills discovery, and `.txt` attachment overflow fallback are adapted with attribution from [`three-water666/webcode`](https://github.com/three-water666/webcode) (MIT License).

## License
MIT — see [`LICENSE`](./LICENSE).
