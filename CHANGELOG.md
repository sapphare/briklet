# Changelog

Notable user-facing changes to Briklet are recorded here. Internal implementation notes and detailed validation history remain in `agent-instructions/HANDOFF.md`.

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) conventions.

## Unreleased

### Added

- Redesigned responsive interface across Home, Library, Reader, Review, Vocabulary, Statistics, and Settings, with light/dark themes and English/Russian localization.
- Bundled reading atmospheres with adjustable opacity, blur, and tint controls.
- Reader multi-word expression selection with touch-friendly handles and parent/form vocabulary linking.
- Optional Brikky AI assistant (bring-your-own OpenRouter or Anthropic API key) with chat, word help, card drafting, cloze exercises, story practice, and platform secure key storage.
- Optional local stdio MCP server (`mcp/`) with default-deny allowlists, preview-then-confirm writes, hash-chained audit logging, and macOS desktop revision-checked sync.
- Schema v11 migrations, versioned JSON backups, Android share-sheet backup export, and Anki CSV vocabulary export.
- GitHub Pages deployment workflow for the live web app, expanded CI verification (logic, MCP, macOS Python, and Playwright UI suites), and `THIRD_PARTY_NOTICES.md`.

### Changed

- Updated MIT license copyright notice to Safar Ghiyasov and added license/repository metadata to `package.json`.
- Updated `vite.config.ts` to support subpath deployments via `VITE_BASE_PATH` and scoped PWA manifest URLs accordingly.
- Organized public docs and archived internal sprint/redesign notes outside the repository.
- Restored portable relative Capacitor module paths in `android/capacitor.settings.gradle` and synced `package-lock.json`.

### Removed

- Removed unused Android template tests, an unreferenced legacy launcher vector, stale internal prompts, and obsolete project metadata.

## 1.0.0 - 2026-09-28

### Added

- Client-side reading, word annotation, vocabulary management, and SM-2 review.
- Browser/PWA, Android, iOS, and macOS packaging projects.
- Local persistence, backups, schema migrations, responsive navigation, and browser regression coverage.
