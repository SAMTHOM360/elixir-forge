# Section 01 — Shell & UI

- **Status:** `[ ]` Not started
- **Phase:** P1
- **Files Owned:** `src/main/window.ts`, `src/renderer/**`, `src/preload/**`
- **Depends On:** `02-workspace-jail`, `03-staging-diff`, `04-web-tab-bridge`, `05-memory-handoff`, `06-api-router`, `07-terminal-safety`
- **Exposes:** Main desktop layout, dark theme system, command palette, lazy pane mounting, user modals

## Purpose
Deliver a sleek, fast, dark-first 3-pane IDE shell (Left: workspace/memory, Center: AI tabs/API chat, Right: Monaco Diff & checkpoints) plus bottom collapsible terminal drawer.

## Checklist
- [ ] Electron main window with `contextIsolation: true`, `nodeIntegration: false`, persisted window bounds
- [ ] Resizable 3-pane layout + collapsible bottom terminal drawer
- [ ] Clean dark theme tokens (Tailwind CSS) + crisp icons (`lucide-react`)
- [ ] Lazy-load Monaco Diff Editor chunk on demand
- [ ] Pending-changes badge counter & quick filter
- [ ] Keyboard shortcuts for switching panes, tabs, accepting/rejecting diffs, and opening handoff modal
- [ ] Ubuntu 22.04 Wayland/X11 launch check

## Open Issues / Notes
- Keep startup bundle lean; never mount hidden `WebContentsView` tabs until first opened.

## Verification
- `npm run dev` opens cleanly on Ubuntu 22.04 & Windows 11 with zero console/security warnings.
