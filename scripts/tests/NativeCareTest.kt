package com.myclawapp.device

// JVM-only test. From the repository root, run
// kotlinc android/app/src/main/java/com/myclawapp/device/GuidedProtocol.kt scripts/tests/NativeCareTest.kt -include-runtime -d care-test.jar
// java -jar care-test.jar
private fun rejected(code: String, test: () -> Any?) {
  val error = runCatching(test).exceptionOrNull()
  check(error is SetupFailure && error.code == code)
}

private fun progressChecks() {
  val received = mutableListOf<String>()
  val progress = GuidedProgress { received.add(it) }
  fun send(text: String) = progress.write(text.toByteArray())
  send("warning\nnot MCSTEP1 pair\nMCSTEP1  pair\nMCSTEP1 unknown\nMCSTEP1 start \n")
  send("MCSTEP1 https\u0000\nMCSTEP1 \u00e9\nMCSTEP1 pair" + "x".repeat(8192) + "MCSTEP1 pair\n")
  send("MCS")
  send("TEP1 verify")
  check(received.isEmpty())
  send("\nMCSTEP1 initialize\nMCSTEP1 packages\nMCSTEP1 packages\nMCSTEP1 verify\n")
  check(received == listOf("verify", "initialize", "packages"))
  send("MCSTEP1 download\nMCSTEP1 start\nMCSTEP1 https\nMCSTEP1 updates\nMCSTEP1 pair\n")
  send("MCSTEP1 start\nMCSTEP1 pair\n")
  check(received == listOf("verify", "initialize", "packages", "download", "start", "https", "updates", "pair"))
  // A retry can skip stages. The previous attempt's cursor must not suppress it.
  val resumed = mutableListOf<String>()
  val retry = GuidedProgress {
    if (it == "start") error("UI detached")
    resumed.add(it)
  }
  retry.write("MCSTEP1 start\nMCSTEP1 packages\nMCSTEP1 https\nMCSTEP1 pair".toByteArray())
  retry.close()
  check(resumed == listOf("https"))
}

fun main() {
  progressChecks()
  val domain = "vps.example"
  val url = "https://$domain/pair#01234567"
  val good = "CARE1 ok ok ok ok no on ok"
  val degraded = "CARE1 failed unknown ok failed yes custom unknown"
  check(GuidedProtocol.receipt(url, domain, false) == (url to null))
  check(GuidedProtocol.receipt(url, domain, true) == (url to null))
  check(GuidedProtocol.receipt("$url\n$degraded", domain, true) == (url to degraded))
  rejected("CLAIM") { GuidedProtocol.receipt("$url\n$good", domain, false) }
  rejected("CLAIM") { GuidedProtocol.receipt("$url\n$good", "other.example", true) }
  rejected("CLAIM") { GuidedProtocol.receipt("${url}9\n$good", domain, true) }
  for (bad in listOf("", " $good", "$good ", "$good\n$good", "$good\nnoise", "$good\u0000",
    "CARE1 ok ok ok ok on no ok", "CARE1 ok ok ok ok yes enabled ok", "CARE1 ok ok ok no on ok")) {
    rejected("CHECK") { GuidedProtocol.report(bad) }
    check(GuidedProtocol.receipt("$url\n$bad", domain, true) == (url to null))
  }
  for (linux in listOf("on", "off", "busy", "custom", "failed", "unknown")) {
    val report = "CARE1 unknown failed unknown failed unknown $linux failed"
    check(GuidedProtocol.report(report) == report)
  }
  check(NativeAction.parse("health") == NativeAction.HEALTH)
  check(NativeAction.parse("enable") == NativeAction.ENABLE)
  for (bad in listOf(null, "ENABLE", "install", "enable\n", "health enable")) {
    rejected("UNSUPPORTED") { NativeAction.parse(bad) }
  }

  val first = "SHA256:" + "A".repeat(43)
  val changed = "SHA256:" + "B".repeat(43)
  val legacy = NativeCare()
  rejected("KEY") { legacy.pending(null, 22) }
  rejected("KEY") { legacy.pending(first.dropLast(1), 22) }
  val pinned = legacy.pending(first, 2222)
  val confirmed = pinned.checked(good)
  check(confirmed.report == good && confirmed.checkedAt != null)
  rejected("KEY") { confirmed.pending(changed, 2222) }
  rejected("PROFILE") { confirmed.pending(first, 22) }
  rejected("CHECK") { pinned.checked("unknown output") }
  // App killed or response lost. Only the previously verified endpoint survives.
  val interrupted = confirmed.pending(first, 2222)
  check(interrupted == pinned && interrupted.report == null && interrupted.checkedAt == null)
  check(interrupted.checked(degraded).report == degraded)
  println("Native care JVM checks passed")
}
