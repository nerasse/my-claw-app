# Guided installation on Android and experimental iOS builds

The [optional iOS bridge](../ios/GuidedSSH/README.md) shares this setup and pairing flow.
Standard iOS builds keep manual and QR pairing.

An Android build with the [guided server package](build-guided.md) can set up one personal
MyClaw server from an empty phone profile. Existing server profiles and builds without the package
keep the usual pairing screen. **Join an existing server** opens that same screen, including the
QR scanner where available. No account or intermediary is required.

This is an experimental installer. Use a disposable, dedicated VPS without personal data while
testing. Do not use a shared machine, an existing MyClaw server, a provider control panel image
or an SSH password you use elsewhere. Use only a build signed by a trusted publisher.

## Prepare a server

1. Rent a fresh x86-64 VPS with Ubuntu 24.04 or Debian 13, systemd, Python 3, at least 4 GB of
   RAM (8 GB recommended) and 30 GB of disk. The provider bills you directly.
2. Use a single public IPv4 address assigned to the server. If using a domain, point just one A
   record at that address. The phone and server must resolve it identically. Do not put a reverse
   proxy, load balancer or CDN in front of this installation.
3. Allow inbound SSH and TCP 80/443 at the provider. Keep all internal service ports private.
   Have independent access to the provider’s recovery console.
4. This path requires root or a user with passwordless sudo and an initial SSH password. If your
   provider uses key-only access, keep that policy and install from the command line instead.

## Install from the phone

From an empty profile choose the installation for your server.

- **Install natively on my VPS** runs MyClaw and its browser directly on Linux under a dedicated
  account. Choose this for a fresh machine with no Docker installation, or to resume a native
  install at its original address. The assistant can use that Linux account's files and programs,
  including its private workspace and provider credentials. It has no automatic administrator
  access. Compatible builds can [enable automatic Linux updates](#native-maintenance-on-android).
  SSH, firewall rules and backups remain your responsibility.
- **Install with Docker Guided** keeps the existing container layout. Choose this to resume a
  Docker install. Older builds with a Docker-only package call it **Install on my VPS**.
- **Join an existing server** pairs without installing. App updates do not migrate servers.

Native installation requires Android and a [compatible build](build-guided.md). Enter the address and check the SSH user and port. Compare the full
SHA-256 fingerprint with the corresponding host key in your provider’s console. For example, on
that independent console, use `ssh-keygen -lf /etc/ssh/ssh_host_ecdsa_key.pub -E sha256`
for ECDSA or substitute `ssh_host_rsa_key.pub` for RSA. Stop on a mismatch. The current Android
transport supports ECDSA and RSA SHA-2 host authentication.

Only after verifying the key, enter the SSH password. The installer uses a pinned SSH connection
to check the server. It does not save the password to preferences. Read the plan before accepting.
The temporary connection expires after five minutes of review. Going back closes it.

Confirming transfers the bundled installer to the VPS. It checks the plan again before
starting MyClaw and Chromium and publishing HTTPS. The certificate identifies your domain or IP publicly. Read the
[Let’s Encrypt terms](https://letsencrypt.org/repository/) before accepting. Keep the app open.
The first invitation comes back on SSH. The normal pairing client claims it over WSS, stores the
device credential and waits for the server to report its available models.

**Native mode** uses **Install natively and pair** or **Resume native setup and pair**.
The phone closes SSH and continues to AI setup. The Linux installer uses systemd, the standard
MyClaw update timer, nginx and automatic certificate renewal. No recovery kit is required here.

During native setup, the phone shows elapsed time and the latest step reported by the VPS,
from checking the installer to preparing the invitation. A retry can skip steps. Some steps
can take several minutes. Older installer packages may show only the waiting message and timer.
The timer runs on the phone and cannot confirm the server is still connected. Pairing starts
only after the phone receives and verifies the invitation.

On a new VPS, native setup can wait up to 15 minutes for the provider’s initialization
(cloud-init) before a deployment of up to 40 minutes. The Android transfer and installation
request times out after one hour, plus up to ten minutes when native maintenance is bundled. Keep MyClaw open. If initialization is still pending or
APT is busy, wait a few minutes, then check the same server again from the same profile. Verify the fingerprint
and review the new plan. If cloud-init failed, dpkg needs repair or the installer cannot safely
resume, keep the VPS intact and have the issue checked before retrying.

### Native maintenance on Android

When the bundled receiver supports maintenance, the native confirmation covers checks and conditional activation of distribution security updates. They run over the verified SSH session before the invitation is issued. A deferred or unavailable update does not interrupt AI setup. A different installation identity, exposed private port or successful anonymous health request stops the operation. Inviting another device does not give it an administrator login.

On the installing profile, open **Settings → My VPS** for the last local check and its time. This is a snapshot. Running a check or enabling updates uses a new, one-time SSH login with root or an administrator with passwordless sudo. The app does not save the SSH password. It binds the SSH fingerprint and port to the installed profile and server URL. Earlier builds did not save a fingerprint. Compare it independently with the provider before the first login. A lost response calls for another check. No reinstallation or new invitation is needed.

Automatic scheduling, recent successful execution and a reboot requested by the OS are separate signals. The installer does not change SSH or firewall policy, arrange backups or schedule reboots. Distribution updates may restart services. Keep independent administrator access. Key-only logins cannot currently use this password form. Do not weaken SSH settings for the app. A package without native maintenance support keeps the older flow.

### Docker

**Docker mode** installs Docker if needed and changes host networking. On Android the guided
build recommends **Install and protect** or **Resume and protect**. Keep the provider console
available for the [recovery check](#protect-the-vps-on-android). The result appears before AI
setup, even if a model is already configured. To defer the changes, choose **Protect later**
and acknowledge the SSH risk. An ordinary invitation never starts protection.

## Finish setup

1. If there is no usable default model, choose **ChatGPT** or **OpenCode Go**. For ChatGPT,
   copy the temporary code, open the OpenAI page, approve access and return to the app.
   For OpenCode Go, open the provider console and paste your Go API key into the app.
   The key is stored on your server. Keep codes and keys private. You can also choose
   **Other providers**. Confirm the suggested model or choose another available one.
2. Answer the [profile questions](settings.md#guided-profile). Pick an assistant style,
   adjust it and review the proposed changes. Only untouched templates are offered.
3. Choose **Save and chat**. The first chat opens in the default workspace. Its welcome
   is local and can show a free-space reading from installation. Tap a suggestion to
   fill the composer, then send a message to test the provider.

An already paired phone can finish this flow without entering SSH details again. The guide
resumes after an interrupted model choice. Unsubmitted answers are kept only while the
form is open. If you deferred setup, trying to send without a model reopens the guide
and preserves your draft. Send it yourself once setup is complete.

If the phone disconnects, an installation already started by systemd can continue. Check the same
host again after a few minutes. A different host key requires verification with the provider.
If MyClaw already has a paired device, open **Settings → Devices → Add a device** on that device
and use **Join an existing server** on this phone. The installer cannot bypass existing pairing.

Never paste a password, fingerprint confirmation, invitation or private key in a support ticket.
The installer does not grant the AI access to SSH. Installation alone does not configure the
provider firewall, a recovery key or periodic off-server backups.

## Protect the VPS on Android

Use this only on a dedicated Docker Guided VPS. Native installations cannot enroll. Open your provider's virtual screen or serial console.
An SSH terminal in a browser cannot verify independent recovery. If no independent console is
available, defer and secure the server separately. iOS does not implement host management.

- **During installation** the phone briefly keeps its verified administrator session through
  pairing. If the handoff expires or setup is interrupted, use the existing server flow.
- **Already paired** update the app in place and connect to the intended profile. Choose
  **Settings → My VPS → Protect my VPS**. The address comes from the current secure connection.
  Check the SSH port and account, independently compare the host fingerprint and enter the
  current SSH password. Review the plan, then choose **Enable protection**. The check does not
  invoke the installer, issue an invitation or edit chat data. Updating the app alone makes
  no host changes. A missing key on this phone cannot establish whether the VPS is protected.

The Android check requires a ready installation and a recognized set of management tools.
It accepts the bundled set and the first Guided 0.7.224 set. Older health checks can require
the pairing page to be available. Do not reopen pairing, disable a firewall or enable password
access to bypass a refusal. A second phone cannot replace the original maintenance enrollment.

1. The phone provisions and tests a restricted maintenance key. Save the console password
   and age identity securely outside the phone and VPS. Avoid clipboard history or sync.
2. Sign in as `myclaw-admin` in the provider console and run `sudo /usr/local/sbin/myclaw-guided`.
   Wait for **Recovery verified**, type `exit` and confirm in the app within six minutes.
3. The server disables SSH password and root logins and enables a host input filter. The phone
   confirms over a separate key login. Background security updates and encrypted local backups
   are enabled. Check the provider firewall and Docker forwarding separately.

If interrupted, keep the kit and check access from the console. The server schedules rollback
ten minutes after enrollment if unconfirmed. Keep the console available even after this deadline.
If the phone has a pending key, use **Check server** first. Only retry after rollback completes
and your original access works. A working chat cannot confirm the server's SSH policy.

**Settings → My VPS** checks health, disk and local backup time. It can start a backup, restart the
engine and browser or request a certificate renewal check. Backups and restarts interrupt sessions.
The phone stores the maintenance identity encrypted using Android Keystore for the active profile.
Forgetting the profile deletes this copy. Revoke lost phones on the server too. The daily encrypted
backups are on the VPS. Copy them off the machine and verify recovery separately.

## Review and testing

- `src/core/guidedInstall.ts` defines the typed bridge, address validation and the invitation check.
  `src/app/GuidedInstallScreen.tsx` controls the steps and defers all pairing to the existing client.
- `EasySshModule.kt` exposes installation and fixed maintenance operations. A session is consumed at most
  once. A changed key, unexpected origin, incompatible plan or occupied server aborts the flow.
  No shell input from the UI is executable. Credentials and remote diagnostics stay out of error text.
- The [JSch notices](../android/app/src/main/assets/notices/jsch.md) ship in the APK.
- Run `node node_modules/jest/bin/jest.js --runInBand guidedInstall GuidedSetup serverCare pairingScreen pairingClient ConnectServer`.
  These tests use a mocked SSH bridge. Before distribution, run the signed build on a real phone,
  verify the certificate from another network and test a network interruption, a changed host key,
  a rejected busy VPS and recovery after a failed first pairing.
