# Build the Android app

For installation and moving projects between devices, see the [user manual](../docs/manual.md#install-on-android).

The APK runs the same React application, Python project library and FastAPI routes on the phone. [Chaquopy](https://chaquo.com/chaquopy/doc/current/android.html) embeds Python 3.12. The build uses Flet's Android wheel index for pydantic-core. The app packages the front end, the Studio Python modules, migrations, the bundled sample and their dependencies. The build does not need an author's library.

## Requirements

Use JDK 17, Gradle 8.10.2, Python 3.12, Node.js 22.12 or later, Android SDK Platform 35 and Build Tools 35.0.0. Configure `JAVA_HOME`, `ANDROID_HOME` and the system path. Run these commands at the repository root.

```sh
npm --prefix frontend ci
npm --prefix frontend run build
gradle -p android :app:assembleDebug
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

The debug build uses `org.tiroma.studio.debug` and has its own library. Release builds use `org.tiroma.studio`. Both include arm64-v8a and x86_64. The minimum SDK is 26. Use a recent Android System WebView.

## Release

Update the version code and name in `app/build.gradle`. Keep your signing key, passwords and configuration outside the checkout. Keep the key available for future updates. To sign with your own existing keystore, put Android Build Tools on the path, set `TIROMA_KEYSTORE` to the keystore path and follow the password prompts.

```sh
gradle -p android :app:assembleRelease
apksigner sign --ks "$TIROMA_KEYSTORE" --out Tiroma-Studio.apk android/app/build/outputs/apk/release/app-release-unsigned.apk
apksigner verify --verbose --print-certs Tiroma-Studio.apk
```

Check the signed build on a device or emulator. Turn off network access, import a sample desktop .tiroma archive, edit a chapter, wait for the local save, and export through the cloud button to Downloads. Import that copy into a separate desktop library and verify the edit and references. Repeat with a Drive provider if available.

## Storage and transport

The WebView intercepts an internal HTTPS origin. Its requests run through an in-process ASGI transport. No server listens on the network. No internet or broad storage permission is requested. Request bodies and exports use temporary app-private files identified by single-use handles. The Android document picker grants access to the files selected by the user. Google Drive transfers are delegated to the selected system storage provider.

Studio stores project data in the app's private files directory. The Android app checks for local backups while active. Save an external archive before clearing app data or uninstalling. Desktop-only conversion tools such as Pandoc are omitted. Large archives may require more memory than a phone can provide.
