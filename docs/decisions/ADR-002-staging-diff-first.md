# ADR-002: All AI File Edits Must Pass Through a Staging Diff Queue

- **Status:** Accepted
- **Date:** 2026-12-22
- **Author / AI:** Planning Session + Gemini

## Context
Tools like `webcode`, `Nexus`, and `fxckmcp` write edits directly to disk. Reviewing mistakes only afterward via `git diff` creates risk and friction, especially when switching between different free web AIs.

## Decision
Every AI-proposed edit (from Web Tabs OR API Agents) enters a **Staging Diff Queue** first. Users preview changes side-by-side in Monaco `<DiffEditor />` and explicitly click **Accept** / **Reject**. Applying accepted edits always creates a rollback checkpoint first.

## Consequences
- Slightly more architecture work in Phase 1 (`03-staging-diff`).
- Dramatically higher trust, safety, and parity across all AI providers.
