# Section 08 — Packaging & Cross-OS CI

- **Status:** `[ ]` Not started
- **Phase:** P2 (early smoke build) / P4 (release CI)
- **Files Owned:** `electron-builder.yml`, `.github/workflows/build.yml`, `build/`
- **Depends On:** All runtime modules + `adapters/` bundled as `extraResources`
- **Exposes:** Installers for Ubuntu 22.04 (`.AppImage`, `.deb`) and Windows 11 (`.exe` NSIS/portable)

## Purpose
Guarantee ElixirForge builds, updates, and runs smoothly on both Ubuntu 22.04 and Windows 11 using free GitHub Actions runners.

## Checklist
- [ ] `electron-builder` config bundling `adapters/*.json` cleanly
- [ ] Verify Ubuntu 22.04 `.AppImage` / `.deb` launch & desktop icon
- [ ] Verify Windows 11 `.exe` launch, paths, and DPI scaling
- [ ] GitHub Actions CI matrix: typecheck + unit tests on `ubuntu-22.04` & `windows-latest`
- [ ] Tagged release workflow uploading Linux & Windows artifacts

## Open Issues / Notes
- Pin `ubuntu-22.04` runner image while testing glibc compatibility.

## Verification
- Green CI run on both `ubuntu-22.04` and `windows-latest` + manual install test.
