# Experimental guided setup for iOS

The optional package adds the `EasySsh` React Native module to MyClawApp. A standard iOS
build keeps QR and manual pairing, with no SSH dependency. A guided build shares the
[installation screens and server checks](../../docs/guided-install.md) with Android. It
installs the server and pairs the phone. Android-only SSH administration is outside the
scope of this bridge. Do not rely on it for account recovery or key management.

## Build on macOS

Use a disposable build checkout. Follow [the iOS build steps](../../docs/ios.md) through
`bundle exec pod install`. From the repository root, set `ARCHIVE` to the reviewed
[installer archive](../../docs/build-guided.md) and `SHA256` to its independently verified
lowercase SHA-256 digest. Verify the archive and run the opt-in step before opening Xcode.

```sh
bundle exec ruby ios/GuidedSSH/enable.rb "$ARCHIVE" "$SHA256"
swift test --package-path ios/GuidedSSH
open ios/MyClawApp.xcworkspace
```

The Ruby helper runs the shared `scripts/prepare-guided.cjs` verifier. It stages the scripts
and installer in `ios/GuidedSSH/Sources/GuidedSSH/Resources/easy/`, links this package and
adds both bridge files to the app target in the local Xcode project. Do not commit the
generated resources or project changes. Use a fresh checkout for a standard build.

The package requires Swift 6.1 or later and uses the app's Swift 5 language mode. It pins
[SwiftNIO SSH 0.15.5](https://github.com/apple/swift-nio-ssh/tree/0.15.5) and resolves its
compatible SwiftNIO 2.x dependencies. Before distribution, review and retain the resolved
package versions and the licenses and notices of all included dependencies.

## Verify before release

The package tests cover host syntax, address filtering, the preflight protocol and the
pairing origin. They do not establish an SSH session. Exercise these steps on a signed app
with a disposable, dedicated server before enabling the feature for users.

1. With the standard project, confirm existing pairing still works and no installer appears.
2. With the opt-in project, verify the host key independently in the provider's recovery
   console. For Ed25519 run `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub -E sha256`.
   For ECDSA use `ssh_host_ecdsa_key.pub`. SSH servers that only offer RSA are unsupported.
3. Confirm that a changed key prevents authentication and that a split DNS answer, another
   service on the server or insufficient privileges stop setup before deployment.
4. Cancel a review and let another expire. Both should require a new check. Confirm the
   accepted plan starts the bundled installer and pairs with the reviewed HTTPS origin.
5. Interrupt setup after deployment begins. Recheck the same host and verify recovery,
   including the already-paired response. Confirm an existing paired profile stays intact.
   Test suspension and reopening on a physical phone. iOS may suspend SSH in the background.

The initial probe always rejects the key before password authentication. The second session
pins the confirmed key, checks a single public IPv4 address and expires after five minutes
of review. The bridge never exports an interactive shell, raw server output or credentials
to logging. The fixed installer returns a one-time invitation to the shared pairing client.
