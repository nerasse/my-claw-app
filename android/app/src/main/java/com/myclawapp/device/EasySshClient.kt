package com.myclawapp.device

import android.util.Base64
import com.facebook.react.bridge.ReadableMap
import com.jcraft.jsch.ChannelExec
import com.jcraft.jsch.HostKey
import com.jcraft.jsch.HostKeyRepository
import com.jcraft.jsch.JSch
import com.jcraft.jsch.Session
import com.jcraft.jsch.UserInfo
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.net.Inet4Address
import java.net.InetAddress
import java.net.UnknownHostException
import java.security.MessageDigest
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

internal class EasySshClient(private val deadline: ScheduledExecutorService) {
  class Pin(private val expected: String? = null) : HostKeyRepository {
    var fingerprint: String? = null
      private set
    var algorithm: String? = null
      private set

    override fun check(host: String?, key: ByteArray): Int {
      val digest = MessageDigest.getInstance("SHA-256").digest(key)
      val actual = "SHA256:" + Base64.encodeToString(digest, Base64.NO_PADDING or Base64.NO_WRAP)
      fingerprint = actual
      algorithm = HostKey(host, key).type
      // The first pass has no expected key and must stop before authentication.
      return if (expected == actual) HostKeyRepository.OK else HostKeyRepository.CHANGED
    }

    override fun add(key: HostKey?, info: UserInfo?) = Unit
    override fun remove(host: String?, type: String?) = Unit
    override fun remove(host: String?, type: String?, key: ByteArray?) = Unit
    override fun getKnownHostsRepositoryID() = "guided-install"
    override fun getHostKey(): Array<HostKey> = emptyArray()
    override fun getHostKey(host: String?, type: String?): Array<HostKey> = emptyArray()
  }

  fun host(value: String?): String {
    val name = value.orEmpty()
    val labels = name.split('.')
    require(name.length in 3..253 && labels.size >= 2 && labels.all {
      it.matches(Regex("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"))
    })
    require(labels.last().matches(Regex("[a-z]{2,63}")) ||
      (labels.size == 4 && labels.all {
        val octet = it.toIntOrNull() ?: -1
        octet in 0..255 && octet.toString() == it
      }))
    return name
  }

  /** Match the installer on the VPS. Do not send a claim to another host on split DNS. */
  fun ipv4(name: String): String {
    val address = try {
      InetAddress.getAllByName(name).distinct().singleOrNull() as? Inet4Address
    } catch (_: UnknownHostException) {
      null
    } ?: throw SetupFailure("ADDRESS")
    // InetAddress doesn't cover shared, documentation, benchmarking and reserved ranges.
    val (a, b, c) = address.address.map { it.toInt() and 0xff }
    if (address.isLoopbackAddress || address.isLinkLocalAddress || address.isSiteLocalAddress ||
      a == 0 || a >= 224 || (a == 100 && b in 64..127) ||
      (a == 192 && b == 0 && (c == 0 || c == 2)) ||
      (a == 198 && (b in 18..19 || b == 51 && c == 100)) ||
      (a == 203 && b == 0 && c == 113)) {
      throw SetupFailure("ADDRESS")
    }
    return address.hostAddress ?: throw SetupFailure("ADDRESS")
  }

  fun session(opts: ReadableMap, pin: Pin, identity: JSch? = null): Session {
    val user = opts.getString("user").orEmpty()
    val port = opts.getInt("port")
    require(user.matches(Regex("[a-z_][a-z0-9_-]{0,31}")) && port in 1..65535)
    val address = ipv4(host(opts.getString("host")))
    return (identity ?: JSch()).getSession(user, address, port).apply {
      setHostKeyRepository(pin)
      setConfig("StrictHostKeyChecking", "yes")
      // Android does not load the Java 11+ providers inside the multi-release JSch jar.
      setConfig("server_host_key", "ecdsa-sha2-nistp256,ecdsa-sha2-nistp384,ecdsa-sha2-nistp521,rsa-sha2-512,rsa-sha2-256")
      setConfig("kex", "ecdh-sha2-nistp256,ecdh-sha2-nistp384,ecdh-sha2-nistp521,diffie-hellman-group14-sha256")
      setConfig("PreferredAuthentications", if (identity == null) "password" else "publickey")
      setConfig("MaxAuthTries", "1")
      setServerAliveInterval(15000)
      setServerAliveCountMax(4)
    }
  }

  fun probe(opts: ReadableMap): Pin {
    val pin = Pin()
    val ssh = session(opts, pin)
    try {
      ssh.connect(15000)
      throw SetupFailure("PROBE")
    } catch (e: com.jcraft.jsch.JSchException) {
      if (pin.fingerprint == null) throw SetupFailure("PROBE")
      return pin
    } finally {
      ssh.disconnect()
    }
  }

  fun authenticate(opts: ReadableMap, domain: String): Session {
    val expected = GuidedProtocol.fingerprint(opts.getString("fingerprint"))
    val pin = Pin(expected)
    val ssh = session(opts, pin)
    try {
      if (ssh.host != ipv4(domain)) throw SetupFailure("ADDRESS")
      val secret = opts.getString("password").orEmpty().toByteArray()
      try {
        require(secret.size in 1..4096)
        ssh.setPassword(secret)
        ssh.connect(20000)
      } finally {
        secret.fill(0)
      }
      return ssh
    } catch (e: Exception) {
      ssh.disconnect()
      if (pin.fingerprint != null && pin.fingerprint != expected) throw SetupFailure("KEY")
      throw e
    }
  }

  fun run(ssh: Session, root: Boolean, args: String, input: ByteArray, seconds: Long,
          exactOutput: Boolean = false, progress: GuidedProgress? = null): String {
    val elevation = if (root) "" else "sudo -n -- "
    return exec(ssh, elevation + "/usr/bin/env -i HOME=/root PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C /bin/bash " + args,
      input, seconds, exactOutput, progress)
  }

  fun maintain(ssh: Session, command: String): String {
    require(command in setOf("probe", "confirm", "status", "restart", "renew", "backup"))
    return exec(ssh, command, byteArrayOf(), if (command == "backup") 2500 else 480)
  }

  private fun exec(ssh: Session, command: String, input: ByteArray, seconds: Long,
                   exactOutput: Boolean = false, progress: GuidedProgress? = null): String {
    val channel = ssh.openChannel("exec") as ChannelExec
    val timeout = deadline.schedule({ ssh.disconnect() }, seconds, TimeUnit.SECONDS)
    try {
      channel.setCommand(command)
      channel.setInputStream(ByteArrayInputStream(input))
      if (progress != null) channel.setErrStream(progress)
      val stream = channel.inputStream
      channel.connect(15000)
      val out = ByteArrayOutputStream()
      val buf = ByteArray(1024)
      try {
        while (true) {
          val n = stream.read(buf)
          if (n < 0) break
          if (out.size() + n > 2048) throw SetupFailure("OUTPUT")
          out.write(buf, 0, n)
        }
        while (ssh.isConnected && !channel.isClosed && !timeout.isDone) Thread.sleep(25)
      } catch (e: java.io.IOException) {
        // The deadline disconnects the session under a blocked read; report the timeout.
        if (!timeout.isDone) throw e
      }
      if (timeout.isDone) throw SetupFailure("TIMEOUT")
      if (channel.exitStatus != 0) throw SetupFailure("EXIT_" + channel.exitStatus)
      val output = out.toString("UTF-8")
      return if (exactOutput) output.removeSuffix("\n") else output.trim()
    } finally {
      timeout.cancel(false)
      channel.disconnect()
    }
  }
}
