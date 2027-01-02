# Bundling the guided installer

Use a reviewed server checkout and run `node scripts/pack-guided.mjs` there. Compare the digest against the reviewed artifact before supplying it to Gradle. Archive provenance matters as much as APK signing. The package includes scripts that the owner can authorize to run as root. Never resolve a mutable "latest" version at runtime.

From `android`, add these two properties to the normal build command. Use the actual absolute path and 64 hexadecimal digits.

```sh
./gradlew :app:assembleGithubRelease \
  -PguidedInstaller=/path/to/my-claw-guided.tar.gz \
  -PguidedSha256="$REVIEWED_SHA256"
```

The APK carries the checked bytes in `assets/easy/myclaw-easy.bin` and the two matching SSH bootstrap scripts. Check the SHA-256 of the extracted asset against the server package before signing. Keep using the normal release signing process. Test builds should use a distinct application ID and a private development key. Never enter administrator credentials in a debug build.

For a dual-mode Android build, verify the server archive also contains `native.tar.gz`, `native/run.sh`, `native/https.sh` and the paired entry points `native/check.sh` and `native/receive.sh`. The Android stager extracts the entry points to `assets/easy/native-check.sh` and `assets/easy/native-receive.sh` from those same reviewed bytes. Compare them before signing. An older archive without a native directory keeps Docker support and clears stale native entry points. Missing or duplicate native entry points fail staging.

The bridge advertises `nativeInstall` with both entry points present. Only `inspect` can choose native mode. The pending session carries the runtime and reviewed plan into `apply`. The installer stores an encrypted per-profile URL hint for the installing device. This hides Docker-only controls and confers no authority. Other phones may lack that hint. The server independently checks the layout.

Android also bundles `assets/easy/check-protection.py` for Docker. The staging script pins the ordered SHA-256 digests of the reviewed maintenance files in that probe. The separate 0.7.224 pin covers the original Guided Android package. Review changes to the helper list or either digest as privileged code. Use a package with the protection-only check to support running hosts without Buildx. The iOS staging path remains unchanged.

A standalone app build without these inputs keeps the ordinary pairing flow. It needs no server checkout, credentials or extra network access. Supplying only one property fails the build.

Exercise the staging contract with `node --test scripts/tests/test_guided_assets.cjs` and `python3 -I -B scripts/tests/test_protection_check.py`.
