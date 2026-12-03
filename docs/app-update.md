# Updating the app from the app

The phone replaces itself with a 45 MB APK it downloads through the server relay, so the Forgejo
token never reaches the device. Four steps, and only the last one is the system's:

```
GET /app-update          → is there a newer version? (server compares, we do not)
GET /app-update/apk      → OkHttp streams it into filesDir/update-staged.apk
verify                   → the archive is this app, moves forward, signed by a key we trust
commit                   → PackageInstaller opens its own confirmation screen
```

## The channel

Both requests carry the channel when the device picked one (`?channel=nightly`); otherwise they
carry nothing and the server answers with its own (`update.channel` in its config.json,
docs/auto-update.md in the server repo). The Settings page offers three choices: Follow server
(the default), Stable, Nightly. The answer names the channel it resolved, and a nightly version
(`0.6.253-nightly.1094`) orders against stable versions and other nightlies in
`compareVersions`: newer than its base, older than the next stable, ordered by its count.

## Store builds (the `fdroid` flavor)

The same sources build two lineages (Gradle flavors, dimension `store`): `github`, which CI
builds and signs, and `fdroid`, which F-Droid's build server rebuilds and signs with its own
key. The flavors are identical except `BuildConfig.APP_STORE`, exposed to JS by the bridge
(`deviceBridge.appStore()`, core/appStore.ts).

A store build does not replace itself: the updater keeps the version check (the modal and the
Updates page say what the relay sees, and that the store may lag a few days) but never downloads
or installs, hides the channel picker and the mobile-data switch, and checks stable only. Every
install and update comes from the store's client. A user cannot cross the lineages without a
reinstall: the signatures differ, Android refuses the install.

A store build also ships no proprietary scanner: the recipe builds it with
`-Pexpo.camera.barcode-scanner-enabled=false`, which turns expo-camera's ML Kit dependencies into
`compileOnly` (nothing proprietary is packaged). The pairing QR scan is hidden on those builds and
the typed code is the route; the github flavor keeps the scan.

## The staged file

`filesDir`, not `cacheDir`: the system reclaims the cache under disk pressure, and a download that
vanishes between "ready" and the install tap is what turned Install into a button that flashed and
did nothing. The version travels beside it (`update-staged.version`) because a staged file that
cannot say what it carries forces the UI to guess, and guessing is what looped.

`stagedApkInfo` asks the disk rather than remembering: the UI only ever offers Install for a file
that is there now.

## Verification

`rejectionReason` refuses anything that is not this package, is not a higher `versionCode`, or was
not signed by a key this install already trusts. Before it existed the only checks were the `PK`
magic and a size the same server announced, so whoever answered the relay got their APK past a
system dialog that says nothing alarming when the signature matches.

## Everything runs off the UI thread

`installStagedApk` verifies **and** commits on a single worker thread (`installWorker`), never on
the main thread. Both halves are expensive: `getPackageArchiveInfo` parses the whole 45 MB archive
and `session.openWrite` + `copyTo` + `fsync` copy it into the session. On the main thread the app
froze at "100% of 45.7 MB" -- the JS had already asked for the install, but a blocked UI thread
cannot redraw -- and the install only appeared after the owner had left and come back. Reported
2026-09-12, `mainHandler.post` until then.

PackageInstaller accepts a call from any thread. Nothing here needs the main one.

## No `canRequestPackageInstalls()` gate

That value is cached per process: after the owner grants the permission and comes back it can still
read false, and the install we refuse is one the system would have accepted. Android's own
behaviour covers the missing permission -- the package installer shows a dialog with a link to the
settings -- so the code commits and treats only a `SecurityException` as a refusal.

## Back with the result

The outcome arrives on `claw:update:install` (`InstallResultReceiver`), and at cold start the
receiver parks it until `drainInstallResult()` runs, once the status listener is subscribed. The
promise from `installStagedApk` resolves when the session is committed, not when the install
finishes: the process is about to be replaced, so only the reopen matters.
