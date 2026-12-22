# ADR-003: Pure-TS Atomic JSON/JSONL MemoryStore Before Native SQLite

- **Status:** Accepted
- **Date:** 2026-12-22
- **Author / AI:** Gemini

## Context
Native Node addons like `better-sqlite3` require ABI rebuilds (`electron-rebuild`) and C++ toolchains on both Ubuntu 22.04 and Windows 11, slowing early development and CI.

## Decision
Define a clean `MemoryStore` TypeScript interface and implement Phase 1–3 with **atomic JSON snapshots + append-only JSONL logs** (zero native compilation). Revisit SQLite only if query speed or dataset size justifies it.

## Consequences
- Instant `npm install` and seamless portability between Ubuntu 22.04 and Windows 11.
- Human-readable local state files (easy to inspect and debug).
- Clean swap path later because consumers only depend on the `MemoryStore` interface.
