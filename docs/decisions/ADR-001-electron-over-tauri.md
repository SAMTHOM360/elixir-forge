# ADR-001: Use Electron Over Tauri for Desktop Shell

- **Status:** Accepted
- **Date:** 2026-12-22
- **Author / AI:** Planning Session + Gemini

## Context
ElixirForge must embed multiple logged-in web-AI tabs (Claude, AI Studio, Qwen, GLM, custom URLs) with isolated account cookies on both **Ubuntu 22.04** and **Windows 11**, while keeping DOM selectors and session behavior predictable.

## Decision
Use **Electron** with `WebContentsView` and isolated `persist:<accountId>` session partitions.

## Alternatives Considered
- **Tauri:** Smaller binary/RAM, but uses WebKitGTK on Ubuntu and WebView2 on Windows — two different engines with divergent cookie handling, login quirks, and DOM behavior.
- **Pure Browser Extension:** Tied to browser chrome, no standalone IDE window or native PTY/staging UI.

## Consequences
- Larger installer (~120–160 MB) and higher baseline RAM if all tabs stay awake.
- Mitigation: lazy-load Monaco, hibernate inactive AI tabs, and avoid shipping unnecessary dependencies.
- Identical Chromium engine on both Ubuntu 22.04 and Windows 11.
