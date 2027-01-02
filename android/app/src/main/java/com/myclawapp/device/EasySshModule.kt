package com.myclawapp.device

import android.os.SystemClock
import android.view.WindowManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.jcraft.jsch.Session
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit

/** Only fixed operations on the signed APK's resources. No JS command or upload API. */
class EasySshModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "EasySsh"

  override fun getConstants(): Map<String, Any> {
    val files = try { context.assets.list("easy")?.toSet().orEmpty() } catch (_: Exception) { emptySet() }
    return mapOf("available" to files.containsAll(listOf("check.sh", "receive.sh", "myclaw-easy.bin")),
      "management" to files.contains("check-protection.py"))
  }

  private class Pending(val connection: Session, val domain: String, val review: String, val root: Boolean,
                        val fingerprint: String, val profile: String, val protectionOnly: Boolean) {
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
    if (protectionOnly) {
      requireProfile(profile, domain, opts.getString("protectionUrl"))
      if (opts.getString("host") != domain) throw SetupFailure("PROFILE")
    }
    val root = opts.getString("user") == "root"
    val ssh = client.authenticate(opts, domain)
    active = ssh
    try {
      val purpose = if (protectionOnly) " protection" else ""
      val line = client.run(ssh, root, "-s -- " + domain + purpose, asset("check.sh"), 60)
      val ok = Regex("EASY1 OK (ubuntu|debian) (fresh|resume) (install|existing) ([0-9]{1,12}) ([0-9]{1,12})")
        .matchEntire(line)
      if (ok == null) {
        val code = Regex("EASY1 (BUSY|RUNNING|CAPACITY|DOCKER|ADDRESS|PRIVILEGE|PLATFORM)")
          .matchEntire(line)?.groupValues?.get(1)
        throw SetupFailure(code ?: "CHECK")
      }
      val (distro, mode, driver, memory, disk) = ok.destructured
      if (profile != DeviceCredentials.active(context)) throw SetupFailure("PROFILE")
      val item = Pending(ssh, domain, listOf(distro, mode, driver).joinToString("-"), root,
        requireNotNull(opts.getString("fingerprint")), profile, protectionOnly)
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
      activity?.runOnUiThread {
        if ((activity.window.attributes.flags and flag) == 0) {
          activity.window.addFlags(flag)
          reset = true
        }
      }
      val data = asset("myclaw-easy.bin")
      require(data.size in 1..10000000)
      val digest = MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it) }
      val script = asset("receive.sh").toString(Charsets.UTF_8).replace("'", "'\\''")
      val args = "-c '" + script + "' easy " + item.domain + " " + item.review + " " + digest
      val url = client.run(item.connection, item.root, args, data, 2700)
      val prefix = "https://" + item.domain + "/pair#"
      if (!url.startsWith(prefix) || !url.removePrefix(prefix).matches(Regex("[0-9A-HJKMNP-TV-Z]{8}"))) {
        throw SetupFailure("CLAIM")
      }
      if (client.ipv4(item.domain) != item.connection.host) throw SetupFailure("ADDRESS")
      if (opts.hasKey("protect") && opts.getBoolean("protect")) {
        if (item.profile != DeviceCredentials.active(context)) throw SetupFailure("PROFILE")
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
      // Take an optional reading after the images have been installed. Do not retain
      // an administrator connection for the welcome screen or delay recovery enrollment.
      val freeMiB = if (afterPairing === item) null else runCatching {
        client.run(item.connection, item.root, "-c 'df -m --output=avail /opt | tail -n 1'", byteArrayOf(), 5)
          .trim().toLongOrNull()?.takeIf { it >= 0 }
      }.getOrNull()
      Arguments.createMap().apply {
        putString("url", url)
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
    care.manage(url, action)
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
