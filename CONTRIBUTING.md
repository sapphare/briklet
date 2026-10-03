# Contributing to Briklet

## What belongs in Git

Commit the files collaborators need to build, test, and understand the app:

- source code, tests, documentation, and intentional static assets;
- dependency lockfiles and project configuration;
- database/schema migrations together with their tests;
- CI workflows and reproducible build or packaging scripts;
- safe environment templates such as `.env.example`, containing placeholders only.

Keep each commit focused. Before opening a pull request, run the same checks as CI:

```sh
npm run lint
npm run build
npm test
npm run test:ui
```

## What must stay out of Git

Do not commit:

- passwords, API tokens, private keys, signing certificates, keystores, or provisioning profiles;
- populated `.env` files, `google-services.json`, or `GoogleService-Info.plist`;
- machine-specific paths and settings such as `local.properties`, `xcuserdata`, or IDE workspace state;
- generated dependencies, build output, coverage, test reports, logs, or OS metadata;
- packaged apps and archives (`.apk`, `.aab`, `.ipa`, `.dmg`, `.zip`) unless the team explicitly decides to publish one as a GitHub Release asset;
- personal app data, imported books, backups, screenshots, or temporary debugging harnesses.

The root and platform-specific `.gitignore` files enforce the common cases. If a local-only file is not ignored yet, add a narrow ignore rule before staging it.

## Before you push

Review exactly what will be shared:

```sh
git status --short
git diff --staged
```

Stage explicit paths (`git add path/to/file`) instead of staging the entire repository blindly. If a secret is staged or committed, do not merely delete it in a later commit: revoke or rotate it immediately, then remove it from Git history before sharing the repository further.

Use pull requests for collaborative changes and avoid force-pushing shared branches. Generated distributables belong in GitHub Releases, not in normal commits.
