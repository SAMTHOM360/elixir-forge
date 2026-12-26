# Section 01 — Shell & UI

- **Status:** `[~]` In progress (Chunk 1.1 complete)
- **Phase:** P1
- **Files Owned:** `src/main/window.ts`, `src/renderer/**`, `src/preload/**`
- **Depends On:** `02-workspace-jail`, `03-staging-diff`, `04-web-tab-bridge`, `05-memory-handoff`, `06-api-router`, `07-terminal-safety`
- **Exposes:** Main desktop layout, dark theme system, command palette, lazy pane mounting, user modals

## Purpose
Deliver a sleek, fast, dark-first 3-pane IDE shell (Left: workspace/memory, Center: AI tabs/API chat, Right: Monaco Diff & checkpoints) plus bottom collapsible terminal drawer.

## Checklist
- [~] Electron main window with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` (window bounds persistence pending)
- [~] 3-pane layout + collapsible bottom terminal drawer (pane resizing pending)
- [x] Clean dark theme tokens (Tailwind CSS v4) + crisp icons (`lucide-react`)
- [x] Lazy-load Monaco Diff Editor chunk on demand (`React.lazy` + `Suspense`, offline bundled)
- [x] v2.4 Modular renderer hooks extracted from `App.tsx` (`src/renderer/src/hooks/{useWorkspaceStaging,useBridgeTabs,useApiAgentChat,useTerminalAndApproval}.ts`)
- [x] v2.4 Editable lazy-loaded Monaco code editor in `FilePreviewPane.tsx` + `MonacoCodeEditor.tsx` (preserves right-click line-range context menu, context-line decorations, sensitive read-only lock, dirty state, `Revert`, `Stage Edit` / `Ctrl+S`, and `Save + Checkpoint`)
- [x] `StagingPane` edit-mode toggle (`Review Diff` vs `Auto-Apply (Checkpoint)`) & `McpModal` (MCP Servers + Skills tabs, gated in `showingOverlay`)
- [ ] Pending-changes badge counter & quick filter
- [ ] Keyboard shortcuts for switching panes, tabs, accepting/rejecting diffs, and opening handoff modal
- [x] Ubuntu 22.04 Wayland/X11 launch check (Electron 45.8.2 verified; harmless VAAPI 1.14 warning noted)

## Open Issues / Notes
- Keep startup bundle lean; never mount hidden `WebContentsView` tabs until first opened.

## Verification
- `npm run dev` opens cleanly on Ubuntu 22.04 & Windows 11 with zero console/security warnings.
