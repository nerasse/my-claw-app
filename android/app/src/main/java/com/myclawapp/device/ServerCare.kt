package com.myclawapp.device

import android.app.AlertDialog
import android.util.Base64
import android.view.WindowManager
import android.widget.TextView
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.jcraft.jsch.JSch
import com.jcraft.jsch.KeyPair
import com.jcraft.jsch.Session
import java.io.ByteArrayOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject

/** The administrator password, recovery kit and maintenance key never cross the JS bridge here. */
internal class ServerCare(private val context: ReactApplicationContext, private val client: EasySshClient) {
  private val manager = "/usr/bin/python3 -I /opt/myclaw-easy-tools/current/manage.py"

  private fun request(record: JSONObject, action: String, expectedAddress: String? = null): String {
    val opts = Arguments.createMap().apply {
      putString("user", "myclaw-admin")
      putString("host", record.getString("domain"))
      putInt("port", record.getInt("port"))
    }
    val keys = JSch()
    val key = Base64.decode(record.getString("identity"), Base64.NO_WRAP)
    try {
      keys.addIdentity("myclaw-maintenance", key, null, null)
      val ssh = client.session(opts, EasySshClient.Pin(record.getString("fingerprint")), keys)
      try {
        require(expectedAddress == null || ssh.host == expectedAddress)
        ssh.connect(20000)
        return client.maintain(ssh, action)
      } finally {
        ssh.disconnect()
      }
    } finally {
      key.fill(0)
      keys.removeAllIdentity()
    }
  }

  fun manage(url: String, action: String): Any {
    val profile = DeviceCredentials.active(context)
    val raw = DeviceCredentials.maintenance(context, profile)
    val record = raw?.let { JSONObject(it) }
    val matched = record != null && url == "wss://" + record.getString("domain") + "/my-claw-app"
    val pending = matched && !requireNotNull(record).optBoolean("confirmed")
    if (action == "available") return if (pending) "pending" else matched
    require(matched && profile == DeviceCredentials.active(context))
    require(action in setOf("status", "restart", "renew", "backup"))
    if (pending) require(action == "status")
    val result = request(requireNotNull(record), action)
    if (pending && result.startsWith("STATUS1 ") && profile == DeviceCredentials.active(context)) {
      DeviceCredentials.saveMaintenance(context, profile, record.put("confirmed", true).toString())
    }
    return result
  }

  fun enroll(ssh: Session, root: Boolean, profile: String, domain: String, fingerprint: String): Boolean {
    // A record left by another server on this profile is stale, not a running enrollment.
    val stored = DeviceCredentials.maintenance(context, profile)
    if (stored != null && runCatching { JSONObject(stored).optString("domain") }.getOrNull() != domain) {
      DeviceCredentials.clearMaintenance(context, profile)
    }
    require(DeviceCredentials.maintenance(context, profile) == null)
    val pair = KeyPair.genKeyPair(JSch(), KeyPair.RSA, 3072)
    val record = JSONObject().put("domain", domain).put("port", ssh.port).put("fingerprint", fingerprint)
    val publicKey: String
    try {
      publicKey = "ssh-rsa " + Base64.encodeToString(pair.publicKeyBlob, Base64.NO_WRAP)
      val buffer = ByteArrayOutputStream()
      pair.writePrivateKey(buffer)
      val bytes = buffer.toByteArray()
      record.put("identity", Base64.encodeToString(bytes, Base64.NO_WRAP))
      bytes.fill(0)
    } finally {
      pair.dispose()
    }
    val kit = client.run(ssh, root, "-c 'exec $manager enroll ${ssh.port}'", publicKey.toByteArray(), 720)
    var confirming = false
    try {
      require(request(record, "probe", ssh.host) == "KEY-OK")
      if (!confirmKit(domain, kit)) return false
      require(profile == DeviceCredentials.active(context))
      // Durable storage and a real second authentication precede any SSH policy change.
      DeviceCredentials.saveMaintenance(context, profile, record.toString())
      require(DeviceCredentials.maintenance(context, profile) == record.toString())
      require(client.run(ssh, root, "-c 'exec $manager secure'", byteArrayOf(), 70) == "TRIAL")
      confirming = true
      require(request(record, "confirm", ssh.host) == "PROTECTED")
      require(profile == DeviceCredentials.active(context))
      DeviceCredentials.saveMaintenance(context, profile, record.put("confirmed", true).toString())
      return true
    } finally {
      // A lost confirmation reply is ambiguous. Keep the key and let the server's timer decide.
      if (!confirming) {
        runCatching { client.run(ssh, root, "-c 'exec $manager rollback'", byteArrayOf(), 60) }
        DeviceCredentials.clearMaintenance(context, profile)
      }
    }
  }

  private fun confirmKit(domain: String, kit: String): Boolean {
    val match = Regex("KIT1 ([A-Za-z0-9_-]{32}) (AGE-SECRET-KEY-1[A-Z0-9]{58})").matchEntire(kit)
      ?: throw SetupFailure("KIT")
    val (password, identity) = match.destructured
    val activity = context.currentActivity ?: return false
    val done = CountDownLatch(1)
    val accepted = AtomicBoolean(false)
    var dialog: AlertDialog? = null
    activity.runOnUiThread {
      if (activity.isFinishing || activity.isDestroyed) {
        done.countDown()
        return@runOnUiThread
      }
      try {
        val box = AlertDialog.Builder(activity)
          .setTitle("Save your recovery kit")
          .setMessage("$domain\n\nUse the provider’s virtual screen or serial console to sign in as myclaw-admin. Run this command and wait for Recovery verified.\n\nsudo /usr/local/sbin/myclaw-guided\n\n" +
            "Console password\n$password\n\nBackup identity\n$identity\n\n" +
            "Save both outside this phone. Anyone with the password can administer the VPS. " +
            "Confirm within six minutes to disable root and password SSH. Cancel keeps current access.")
          .setNegativeButton("Cancel", null)
          .setPositiveButton("Saved and tested") { _, _ -> accepted.set(true) }
          .setOnDismissListener { done.countDown() }
          .create()
        dialog = box
        box.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE or WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        box.show()
        box.findViewById<TextView>(android.R.id.message)?.setTextIsSelectable(true)
      } catch (_: Exception) {
        done.countDown()
      }
    }
    try {
      return done.await(6, TimeUnit.MINUTES) && accepted.get()
    } finally {
      activity.runOnUiThread { dialog?.dismiss() }
    }
  }
}
