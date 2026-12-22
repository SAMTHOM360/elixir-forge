# ElixirForge — Vision, Mission & Non-Negotiables

## Mega-Dream Goal
Build a **free-tier-driven, Antigravity-class standalone desktop coding environment** where developers seamlessly combine **free logged-in browser AI tabs** (Google AI Studio, Claude Web, Qwen, GLM, custom URLs), **multiple accounts**, and **free-tier API keys** — backed by **shared local memory, instant limit-switching handoff, and pre-change Git-style diff review**, completely independent of VS Code.

## Vision
No single free AI limit should ever stop a coding session. Every AI becomes an interchangeable worker operating on **one trusted local project brain**, with full human review before any code touches disk.

## Mission
Deliver a **fast, reliable, lightweight, beautifully crafted desktop IDE** for **Ubuntu 22.04 and Windows 11** that turns $0 web-AI tabs and free API tiers into a safe, cohesive, high-leverage coding workflow.

## Non-Negotiables (The 6 Pillars)
1. **$0 Core:** Completely free-tier driven (web tabs + free API keys). Zero mandatory subscriptions.
2. **Pre-Change Safety:** Staging Diff Queue + Monaco side-by-side comparison + checkpoints/rollback. Zero blind overwrites.
3. **Provider Freedom:** Built-in isolated AI tabs, multiple accounts per site, user-defined custom sites (GLM, Qwen, any URL), Chrome CDP attach mode, and OpenAI-compatible free APIs (including OmniRoute).
4. **Externalized Memory & Handoff:** Project goals, tasks, decisions, and diffs live locally inside ElixirForge — never trapped inside a single chat tab.
5. **Speed, Reliability & Lightweight Design:** Fast cold start, lazy-loaded heavy panes, tab hibernation, graceful recovery when a web AI changes its DOM.
6. **Multi-OS Parity & Great UI:** Crisp dark-first UI, keyboard-friendly workflows, and consistent behavior across Ubuntu 22.04 and Windows 11.

## Explicit Non-Goals (Scope Guardrails — Prevents Drift)
- NOT rebuilding full VS Code (no extension marketplace or LSP farm in v1).
- NOT shipping paid cloud backends, mandatory user accounts, or telemetry.
- NOT bypassing site authentication illegally — uses standard isolated browser sessions or user-launched Chrome CDP.
- NOT hardcoding brittle site selectors inside core logic (keep all selectors in editable `adapters/*.json`).
- NOT introducing heavy native C++ addons in early phases when a clean pure-TS solution is fast and portable across Ubuntu 22 & Win 11.
