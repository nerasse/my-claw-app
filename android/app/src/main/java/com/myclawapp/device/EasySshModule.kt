package com.myclawapp.device

import android.os.SystemClock
import android.view.WindowManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.jcraft.jsch.Session
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit

/** Only fixed operations on the signed APK's resources. No JS command or upload API. */
class EasySshModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "EasySsh"

  private enum class InstallRuntime(val check: String, val receive: String) {
    DOCKER("check.sh", "receive.sh"),
    NATIVE("native-check.sh", "native-receive.sh")
  }

  private val files by lazy {
    try { context.assets.list("easy")?.toSet().orEmpty() } catch (_: Exception) { emptySet() }
  }

  private fun supports(runtime: InstallRuntime) =
    files.containsAll(listOf(runtime.check, runtime.receive, "myclaw-easy.bin"))

  private val supportsCare get() = supports(InstallRuntime.NATIVE) && "native-care.py" in files

  override fun getConstants(): Map<String, Any> = mapOf(
    "available" to supports(InstallRuntime.DOCKER),
    "nativeInstall" to supports(InstallRuntime.NATIVE),
    "nativeCare" to supportsCare,
    "management" to files.contains("check-protection.py"))

  private class Pending(val connection: Session, val domain: String, val review: String, val root: Boolean,
                        val fingerprint: String, val profile: String, val protectionOnly: Boolean,
                        val runtime: InstallRuntime) {
    val handle = UUID.randomUUID().toString()
    val expires = SystemClock.elapsedRealtime() + TimeUnit.MINUTES.toMillis(5)
  }

  private val executor = ScheduledThreadPoolExecutor(1)
  private val deadline = ScheduledThreadPoolExecutor(1)
  private val client = EasySshClient(deadline)
  private val care = ServerCare(context, client)
  @Volatile private var afterPairing: Pending? = null
  @Volatile private var protectionLost: String? = null
  @Volatile private var opened: Pending? = null
  @Volatile private var active: Session? = null

  private fun enter(promise: Promise, run: () -> Any?) {
    executor.execute {
      try {
        promise.resolve(run())
      } catch (e: SetupFailure) {
        promise.reject("E_EASY_" + e.code, "Guided installation failed")
      } catch (_: Exception) {
        promise.reject("E_EASY_SSH", "SSH connection failed")
      }
    }
  }

  private fun asset(name: String) = context.assets.open("easy/" + name).use { it.readBytes() }

  private fun wantsProtection(opts: ReadableMap) = opts.hasKey("protect") && opts.getBoolean("protect")

  private fun requireProfile(profile: String, domain: String, url: String?) {
    if (url != "wss://$domain/my-claw-app" || !DeviceCredentials.matchesProfile(context, profile, url)) {
      throw SetupFailure("PROFILE")
    }
    if (!ClawConnectionService.connectedTo(profile, url)) throw SetupFailure("OFFLINE")
  }

  private fun checkProtection(item: Pending) {
    val result = client.run(item.connection, item.root, "-c 'exec python3 -I -B - ${item.domain}'",
      asset("check-protection.py"), 30)
    if (result == "PROTECTED") throw SetupFailure("PROTECTED")
    if (result != "READY") throw SetupFailure("UNSUPPORTED")
  }

  @ReactMethod fun probe(opts: ReadableMap, promise: Promise) = enter(promise) {
    val pin = client.probe(opts)
    Arguments.createMap().apply {
      putString("fingerprint", pin.fingerprint)
      putString("algorithm", pin.algorithm)
    }
  }

  @ReactMethod fun inspect(opts: ReadableMap, promise: Promise) = enter(promise) {
    opened?.connection?.disconnect()
    opened = null
    val domain = client.host(opts.getString("domain"))
    val profile = DeviceCredentials.active(context)
    val protectionOnly = opts.hasKey("protectionUrl")
    val runtime = when (if (opts.hasKey("runtime")) opts.getString("runtime") else "docker") {
      "docker" -> InstallRuntime.DOCKER
      "native" -> InstallRuntime.NATIVE
      else -> throw SetupFailure("UNSUPPORTED")
    }
    if (!supports(runtime) || opts.hasKey("nativeCare") ||
      (runtime == InstallRuntime.NATIVE && (protectionOnly || wantsProtection(opts)))) {
      throw SetupFailure("UNSUPPORTED")
    }
    if (runtime == InstallRuntime.NATIVE) {
      // Re-running setup against a known endpoint must not silently replace its SSH identity.
      DeviceCredentials.nativeInstall(context, profile, "wss://$domain/my-claw-app")
        ?.pending(opts.getString("fingerprint"), opts.getInt("port"))
    }
    if (protectionOnly) {
      requireProfile(profile, domain, opts.getString("protectionUrl"))
      if (opts.getString("host") != domain) throw SetupFailure("PROFILE")
    }
    val root = opts.getString("user") == "root"
    val ssh = client.authenticate(opts, domain)
    active = ssh
    try {
      val purpose = if (protectionOnly) " protection" else ""
      val line = client.run(ssh, root, "-s -- " + domain + purpose, asset(runtime.check), 60)
      val drivers = if (runtime == InstallRuntime.NATIVE) "native" else "install|existing"
      val ok = Regex("EASY1 OK (ubuntu|debian) (fresh|resume) ($drivers) ([0-9]{1,12}) ([0-9]{1,12})")
        .matchEntire(line)
      if (ok == null) {
        if (runtime == InstallRuntime.NATIVE && line == "EASY1 NATIVE") throw SetupFailure("NATIVE")
        val code = Regex("EASY1 (BUSY|RUNNING|CAPACITY|DOCKER|ADDRESS|PRIVILEGE|PLATFORM)")
          .matchEntire(line)?.groupValues?.get(1)
        throw SetupFailure(code ?: "CHECK")
      }
      val (distro, mode, driver, memory, disk) = ok.destructured
      if (profile != DeviceCredentials.active(context)) throw SetupFailure("PROFILE")
      val item = Pending(ssh, domain, listOf(distro, mode, driver).joinToString("-"), root,
        requireNotNull(opts.getString("fingerprint")), profile, protectionOnly, runtime)
      if (protectionOnly) {
        requireProfile(profile, domain, opts.getString("protectionUrl"))
        if (mode != "resume" || driver != "existing") throw SetupFailure("UNSUPPORTED")
        checkProtection(item)
      }
      opened = item
      executor.schedule({
        if (opened === item) {
          opened = null
          ssh.disconnect()
        }
      }, 5, TimeUnit.MINUTES)
      Arguments.createMap().apply {
        putString("session", item.handle)
        putString("distro", distro)
        putString("mode", mode)
        putString("driver", driver)
        putDouble("memory", memory.toDouble())
        putDouble("disk", disk.toDouble())
      }
    } catch (e: Exception) {
      opened = null
      ssh.disconnect()
      throw e
    } finally {
      active = null
    }
  }

  private fun consume(opts: ReadableMap, protectionOnly: Boolean): Pending {
    val item = opened
    if (item == null || item.handle != opts.getString("session")) throw SetupFailure("SESSION")
    opened = null
    try {
      if (item.protectionOnly != protectionOnly || SystemClock.elapsedRealtime() >= item.expires ||
        !item.connection.isConnected) throw SetupFailure("SESSION")
      if (item.profile != DeviceCredentials.active(context)) throw SetupFailure("PROFILE")
      if (client.ipv4(item.domain) != item.connection.host) throw SetupFailure("ADDRESS")
      return item
    } catch (e: Exception) {
      item.connection.disconnect()
      throw e
    }
  }

  /** An existing phone can never deploy, replace a profile or claim a new invitation on this path. */
  @ReactMethod fun protectExisting(opts: ReadableMap, promise: Promise) = enter(promise) {
    val item = consume(opts, true)
    active = item.connection
    try {
      requireProfile(item.profile, item.domain, opts.getString("url"))
      enroll(item)
    } finally {
      item.connection.disconnect()
      active = null
    }
  }

  private fun enroll(item: Pending): Boolean {
    if (client.ipv4(item.domain) != item.connection.host) throw SetupFailure("ADDRESS")
    checkProtection(item)
    return care.enroll(item.connection, item.root, item.profile, item.domain, item.fingerprint)
  }

  @ReactMethod fun apply(opts: ReadableMap, promise: Promise) = enter(promise) {
    val item = consume(opts, false)
    active = item.connection
    val activity = context.currentActivity
    val flag = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
    var reset = false
    try {
      // Only inspect chooses the pair of scripts. A consumed review cannot change runtime.
      val protect = wantsProtection(opts)
      val isNative = item.runtime == InstallRuntime.NATIVE
      val withCare = opts.hasKey("nativeCare") && opts.getBoolean("nativeCare")
      if (opts.hasKey("runtime") || opts.hasKey("protectionUrl") || (isNative && protect) ||
        (withCare && (!isNative || !supportsCare))) {
        throw SetupFailure("UNSUPPORTED")
      }
      activity?.runOnUiThread {
        if ((activity.window.attributes.flags and flag) == 0) {
          activity.window.addFlags(flag)
          reset = true
        }
      }
      val data = asset("myclaw-easy.bin")
      require(data.size in 1..10000000)
      val digest = MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it) }
      val script = asset(item.runtime.receive).toString(Charsets.UTF_8).replace("'", "'\\''")
      val args = "-c '" + script + "' easy " + item.domain + " " + item.review + " " + digest +
        if (withCare) " care" else ""
      val endpoint = "wss://${item.domain}/my-claw-app"
      val installation = if (isNative) NativeCare(item.fingerprint, item.connection.port) else null
      if (withCare && DeviceCredentials.nativeInstall(context, item.profile, endpoint)?.report != null) {
        DeviceCredentials.recordInstallation(context, item.profile, endpoint, installation)
      }
      // The optional care step runs inside the same verified installer session, before pairing.
      val seconds = when { withCare -> 4200L; isNative -> 3600L; else -> 2700L }
      val progress = if (!isNative) null else GuidedProgress { phase ->
        if (active === item.connection) {
          context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit("MyClawGuidedProgress", Arguments.createMap().apply {
              putString("session", item.handle)
              putString("phase", phase)
            })
        }
      }
      val output = client.run(item.connection, item.root, args, data, seconds, exactOutput = withCare, progress = progress)
      val (url, report) = GuidedProtocol.receipt(output, item.domain, withCare)
      if (client.ipv4(item.domain) != item.connection.host) throw SetupFailure("ADDRESS")
      if (item.profile != DeviceCredentials.active(context)) throw SetupFailure("PROFILE")
      // A settings hint must never cost the user an already issued invitation.
      runCatching {
        DeviceCredentials.recordInstallation(context, item.profile, endpoint, installation?.checked(report))
      }
      if (protect) {
        afterPairing?.connection?.disconnect()
        protectionLost = null
        afterPairing = item
        executor.schedule({
          if (afterPairing === item) {
            afterPairing = null
            protectionLost = item.domain
            item.connection.disconnect()
          }
        }, 75, TimeUnit.SECONDS)
      } else {
        protectionLost = null
      }
      // Take an optional reading after installation. Do not retain
      // an administrator connection for the welcome screen or delay recovery enrollment.
      val freeMiB = if (afterPairing === item) null else runCatching {
        client.run(item.connection, item.root, "-c 'df -m --output=avail /opt | tail -n 1'", byteArrayOf(), 5)
          .trim().toLongOrNull()?.takeIf { it >= 0 }
      }.getOrNull()
      Arguments.createMap().apply {
        putString("url", url)
        if (report != null) putString("care", report)
        if (freeMiB != null) putDouble("diskFreeMiB", freeMiB.toDouble())
      }
    } finally {
      active = null
      if (afterPairing !== item) item.connection.disconnect()
      activity?.runOnUiThread { if (reset) activity.window.clearFlags(flag) }
    }
  }

  @ReactMethod fun afterPair(url: String, promise: Promise) = enter(promise) {
    val item = afterPairing
    if (item == null) {
      // The handoff window closed before the phone paired: tell it protection was not applied.
      val lost = protectionLost
      protectionLost = null
      return@enter if (lost != null && url == "wss://" + lost + "/my-claw-app") false else null
    }
    afterPairing = null
    active = item.connection
    try {
      require(item.profile == DeviceCredentials.active(context) && url == "wss://" + item.domain + "/my-claw-app")
      enroll(item)
    } finally {
      item.connection.disconnect()
      active = null
    }
  }

  @ReactMethod fun manage(url: String, action: String, promise: Promise) = enter(promise) {
    val result = care.manage(url, action)
    val profile = DeviceCredentials.active(context)
    if (action == "available" && result == false && DeviceCredentials.matchesProfile(context, profile, url) &&
      DeviceCredentials.nativeInstall(context, profile, url) != null) "native"
    else result
  }

  /** Invitations alone never create this marker or grant an administrator connection. */
  private fun installedHere(profile: String, url: String): NativeCare {
    if (!supportsCare) throw SetupFailure("UNSUPPORTED")
    if (!DeviceCredentials.matchesProfile(context, profile, url)) throw SetupFailure("PROFILE")
    return DeviceCredentials.nativeInstall(context, profile, url) ?: throw SetupFailure("PROFILE")
  }

  @ReactMethod fun nativeReport(url: String, promise: Promise) = enter(promise) {
    val record = installedHere(DeviceCredentials.active(context), url)
    Arguments.createMap().apply {
      record.fingerprint?.let { putString("fingerprint", it) }
      record.port?.let { putInt("port", it) }
      record.report?.let { putString("report", it) }
      record.checkedAt?.let { putDouble("checkedAt", it.toDouble()) }
    }
  }

  /** Fixed, one-shot administration of an existing native install. No install or pairing path. */
  @ReactMethod fun nativeMaintain(opts: ReadableMap, promise: Promise) = enter(promise) {
    val action = NativeAction.parse(opts.getString("action"))
    val domain = client.host(opts.getString("domain"))
    if (opts.getString("host") != domain) throw SetupFailure("PROFILE")
    val url = opts.getString("url") ?: throw SetupFailure("PROFILE")
    val profile = DeviceCredentials.active(context)
    requireProfile(profile, domain, url)
    val record = installedHere(profile, url)
    val pending = record.pending(opts.getString("fingerprint"), opts.getInt("port"))
    val ssh = client.authenticate(opts, domain)
    active = ssh
    try {
      fun checkTarget() {
        if (client.ipv4(domain) != ssh.host) throw SetupFailure("ADDRESS")
        requireProfile(profile, domain, url)
      }
      checkTarget()
      DeviceCredentials.recordInstallation(context, profile, url, pending)
      val args = "-c 'exec /usr/bin/python3 -I -B - $domain ${action.command}'"
      val output = client.run(ssh, opts.getString("user") == "root", args, asset("native-care.py"),
        action.timeoutSeconds, exactOutput = true)
      val report = GuidedProtocol.report(output)
      checkTarget()
      DeviceCredentials.recordInstallation(context, profile, url, pending.checked(report))
      report
    } finally {
      active = null
      ssh.disconnect()
    }
  }

  @ReactMethod fun close(opts: ReadableMap, promise: Promise) = enter(promise) {
    val handle = opts.getString("session")
    opened?.takeIf { it.handle == handle }?.let {
      opened = null
      it.connection.disconnect()
    }
    afterPairing?.takeIf { it.handle == handle }?.let {
      afterPairing = null
      it.connection.disconnect()
    }
    null
  }

  override fun invalidate() {
    afterPairing?.connection?.disconnect()
    afterPairing = null
    active?.disconnect()
    opened?.connection?.disconnect()
    opened = null
    executor.shutdownNow()
    deadline.shutdownNow()
    super.invalidate()
  }
}
