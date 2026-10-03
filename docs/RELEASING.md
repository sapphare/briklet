# Release checklist

Release packages are generated artifacts. Keep them out of normal commits and attach them to a GitHub Release instead.

## 1. Prepare

- Confirm the working tree contains only intended source changes.
- Update `CHANGELOG.md` and move relevant items from **Unreleased** into a versioned section.
- Choose a semantic version and create a release branch or pull request.
- Never package credentials, local app data, imported books, or signing material.

## 2. Verify

Run the CI sequence:

```sh
npm ci
npm run lint
npm run build
npm test
npm run test:ui
```

Follow the platform-specific build notes in `macos/README.md` and `ios/README.md`. Android builds must run `npx cap sync android` before Gradle packaging.

Verify every native shell embeds the same JavaScript and CSS produced in `dist/`. Smoke-test each package on its target platform.

## 3. Publish

- Merge the reviewed release changes.
- Tag the release as `vMAJOR.MINOR.PATCH`.
- Create a GitHub Release from that tag and paste the matching changelog section into its notes.
- Attach the requested artifacts, such as the web zip, APK, unsigned IPA, or macOS zip/DMG. Clearly label unsigned packages.
- Record artifact checksums and the completed validation in `agent-instructions/HANDOFF.md`.

Do not commit the generated archives or installers back into the source tree.
