# Changelog

Notable user-facing changes to Briklet are recorded here. Internal implementation notes and detailed validation history remain in `agent-instructions/HANDOFF.md`.

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) conventions.

## Unreleased

### Changed

- Organized brand sources under `assets/brand/` and maintainer utilities under `tools/`.
- Added contributor, security, and release documentation for GitHub collaboration.
- Hardened exclusions for credentials, machine-local settings, build output, and release packages.

### Removed

- Removed unused Android template tests, an unreferenced legacy launcher vector, stale internal prompts, and obsolete project metadata.

## 1.0.0 - 2026-09-28

### Added

- Client-side reading, word annotation, vocabulary management, and SM-2 review.
- Browser/PWA, Android, iOS, and macOS packaging projects.
- Local persistence, backups, schema migrations, responsive navigation, and browser regression coverage.
