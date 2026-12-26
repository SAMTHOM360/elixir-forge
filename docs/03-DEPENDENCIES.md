# ElixirForge — Cross-Section Dependencies & Impact Matrix

> Before modifying any shared contract, IPC channel, adapter schema, or storage format, check every downstream consumer below.

| Producer Section | Shared Contract / Export | Consumed By | If Changed, Also Update / Re-test |
|---|---|---|---|
| `02-workspace-jail` | `normalizeRelPath()`, `isPathInsideRoot()`, `assertInsideJail()`, `readTextPreserveEol()`, `searchInWorkspace()`, `eol.ts`, `workspace:*` IPC | `01-shell-ui` (`WorkspacePane`), `03-staging-diff`, `04-web-tab-bridge`, `05-memory-handoff`, `06-api-router`, `07-terminal-safety` | Re-run `npm test` (jail-escape, Win32 `\`, search tests); verify LF/CRLF preservation |
| `03-staging-diff` | `PendingEdit`, `StagingQueue`, `CheckpointStore`, `staging:*` & `checkpoint:*` IPC | `01-shell-ui` (`StagingPane`, `SimpleDiffView` -> Monaco in 1.3b), `04-web-tab-bridge`, `05-memory-handoff`, `06-api-router` | Update edit parser in `04`, tool executor in `06`, and workspace-switch clear hook in `main/ipc/workspace.ts` |
| `04-web-tab-bridge` | `SiteAdapter`, `parseElixirBlocks()` (attr + body-header), `applyPatchHunks()`, `dom-scripts.ts` (deep shadowRoot + sibling-header), `TabManager`, `BridgeRunner`, `cdp-bridge`, `BridgeCaptureOptionsDto` (`statusOnly`), `tabs:*`/`cdp:*`/`bridge:*` IPC | `01-shell-ui` (`WebTabsPane`, `BridgeComposer`, `CdpAttachModal`, `NewTabModal`), `03-staging-diff` (`getSharedStagingQueue`), `05-memory-handoff` | Validate `adapters/*.json` + run `npm test` (`web-tab-core` & `dom-scripts`) |
| `05-memory-handoff` | `MemoryStore` (`JsonFileMemoryStore`), `TaskState`, `MemoryEvent`, `buildHandoffBrief()`, `getSharedMemoryStore()`, `memory:*` & `handoff:build-brief` IPC | `01-shell-ui` (`SharedMemoryPanel`, `HandoffModal`, `BridgeComposer`), `03-staging-diff` (accept/reject/rollback logs), `04-web-tab-bridge` (read/search/stage/limit_hit logs), `06-api-router` | Keep storage behind `MemoryStore` interface; re-run `npm test` (`memory-handoff.test.ts`) |
| `06-api-router` | `ApiRouter` (`completeStream`), `runApiAgentTurn()`, `ProviderConfig`, `PROVIDER_PRESETS` (incl. OmniRoute), `compressHandoffBrief()`, `compressErrorLog()`, `providers:*` IPC (incl. `run-agent`/`agent-event`) | `01-shell-ui` (`ProvidersModal`, `ApiChatPane`, `WebTabStrip`), `05-memory-handoff` (`HandoffModal` `Tighten (API)` + `API Chat` target) | Verify OpenAI-compatible & OmniRoute payloads + run `npm test` (`api-router.test.ts`, `api-agent.test.ts`) |
| `07-terminal-safety` | `evaluateCommandRisk()`, `ApprovalTokenStore`, `detectDefaultShell()`, `truncateCommandOutput()`, `terminal:*` IPC | `01-shell-ui` (`TerminalPane`, `CommandApprovalModal`), `06-api-router` (ready for guarded `run_command`) | Never allow auto-run bypass of catastrophic checks + run `npm test` (`command-guard.test.ts`) |
| `v2.1-tool-engine` | `ToolRegistry`, `parseMcpToolCalls()`, `formatMcpResults()`, `buildInitPrompt()`, `tools:*` IPC (`TOOLS_GET_EDIT_MODE`, `TOOLS_SET_EDIT_MODE`, `TOOLS_APPROVE_EXECUTE`) | `04-web-tab-bridge` (`BridgeRunner`), `06-api-router` (`api-agent.ts`), `01-shell-ui` (`StagingPane` editMode toggle, `CommandApprovalModal`) | Verify JSON tool calls across web tabs & API agent + run `npm test` (`tool-engine.test.ts`, `api-agent.test.ts`) |
| `src/shared/` | IPC channel names & TypeScript DTOs | `src/main/`, `src/preload/`, `src/renderer/` | Run full `tsc --noEmit` across main, preload, core, and renderer |
| `08-packaging-ci` | `electron-builder` config, build paths | All runtime modules (`adapters/` extraResources, native modules) | Verify packaged app finds `adapters/` on both Ubuntu 22 & Win 11 |

## Interlink Checklist
Whenever a change touches any row above:
1. Add **`Cross-Deps Impacted:`** in `docs/CHANGELOG-AI.md`.
2. Update this table if a new contract or consumer is added.
3. Add a brief note under the affected consumer section's *Open Issues* if it still needs follow-up.
