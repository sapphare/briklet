# Security Policy

## Reporting a vulnerability

Please do not open a public issue for a suspected vulnerability or exposed credential. Use GitHub's private vulnerability reporting feature for this repository when available, or contact a repository maintainer privately.

Include the affected version, reproduction steps, impact, and any suggested mitigation. Avoid including real user data, tokens, or private keys in the report.

## Data model

Briklet is local-first and has no application backend or user accounts. Imported texts, vocabulary, settings, and reading progress remain on the user's device unless the user explicitly exports or shares them.

Security-sensitive areas include imported EPUB/FB2 HTML sanitization, URL handling, backup import, native shell bridges, packaged application signing, and dependency updates.

## Supported versions

Security fixes are applied to the latest source and newest published release. Older standalone packages may not receive patches; users should upgrade to the newest release.
