# Briklet for iOS

The native iOS shell is a Capacitor 8 project in `ios/App/App.xcodeproj`.
Its bundle identifier is `com.briklet.app`, deployment target is iOS 15, and
the checked-in web assets match the latest `dist/` build.

## Refresh the native project

Run this after every web-app change:

```sh
npm run ios:sync
```

This builds the web app, copies `dist/` into the native shell, and updates
Capacitor packages.

## Build an IPA

Requirements:

- Full Xcode installed in `/Applications/Xcode.app` (Command Line Tools alone
  cannot build an iOS archive).
- An Apple ID added in Xcode.
- A Development Team selected for the `App` target. A paid Apple Developer
  membership is required for normal distributable/TestFlight/App Store IPAs.

Then:

1. Run `npm run ios:sync`.
2. Open `ios/App/App.xcodeproj` in Xcode.
3. In **Signing & Capabilities**, select the team and confirm that
   `com.briklet.app` is available to it.
4. Choose **Any iOS Device (arm64)** as the destination.
5. Use **Product → Archive**, then **Distribute App** in Organizer to export
   the signed IPA or upload it to TestFlight/App Store Connect.

Do not commit Xcode user data, signing certificates, provisioning profiles, or
exported archives. The generated `.gitignore` excludes local Xcode state.
