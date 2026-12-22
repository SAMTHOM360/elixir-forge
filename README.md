# ElixirForge

> Free-tier-driven standalone AI coding IDE for **Ubuntu 22.04** and **Windows 11** — isolated web-AI tabs, free API fallback, shared handoff memory, and pre-change Monaco diff review.

## Why ElixirForge?

Existing tools each solve only one piece of the puzzle:
- Browser-tab bridges (`webcode`, `MCP SuperAssistant`) lack pre-change side-by-side diff approval and seamless cross-AI handoff memory.
- API agent IDEs (`Cline`, `Roo Code`) require API keys and do not drive free logged-in web AI tabs.
- Remote MCP servers (`fxckmcp`) rely on native MCP connector availability per platform/region.

**ElixirForge** unifies all of them into one lightweight, standalone desktop app with **$0 mandatory cost**.

## Planned Stack
- **Desktop Shell:** Electron (Chromium parity on Ubuntu 22.04 & Windows 11) + `WebContentsView`
- **UI:** React + TypeScript + Vite + Tailwind CSS
- **Diff Review:** Monaco `<DiffEditor />` backed by a Staging Diff Queue & checkpoints
- **Storage:** Pure-TS atomic JSON / append-only JSONL behind a `MemoryStore` interface (swappable to SQLite later)
- **Terminal:** `xterm.js` + `node-pty` (guarded by command safety approvals)
- **Packaging:** `electron-builder` + GitHub Actions (`.AppImage`/`.deb` & `.exe`)

## Documentation & Multi-AI Sync
This repo is built to stay coherent across multiple AI assistants and sessions:
- [`AGENTS.md`](./AGENTS.md) — Mandatory workflow rules for every AI
- [`docs/00-VISION.md`](./docs/00-VISION.md) — North Star, non-negotiables, and non-goals
- [`docs/01-STATUS.md`](./docs/01-STATUS.md) — Compact live status dashboard
- [`docs/02-ARCHITECTURE.md`](./docs/02-ARCHITECTURE.md) — System design & IPC boundaries
- [`docs/03-DEPENDENCIES.md`](./docs/03-DEPENDENCIES.md) — Cross-section dependency & impact matrix
- [`docs/CHANGELOG-AI.md`](./docs/CHANGELOG-AI.md) — Append-only AI handoff log (newest first)
- [`docs/sections/`](./docs/sections/) — Section-wise specs and progress checklists
- [`docs/decisions/`](./docs/decisions/) — Architecture Decision Records (ADRs)

## Current Status
**Phase 0 — Foundation & Docs Complete.** Ready to scaffold Phase 1 (`01-shell-ui`, `02-workspace-jail`, `03-staging-diff`).

## Requirements
- Node.js **22 LTS** (verified: `v22.22.0` on Ubuntu 22.04)
- npm 10+
- Git

## License
To be finalized (`MIT`, `GPL-3.0`, or `AGPL-3.0`).
