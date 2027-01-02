package com.myclawapp.device

/** The UI uses only known error codes. Never forward a terminal or library error to diagnostics. */
internal class SetupFailure(val code: String) : Exception()

internal enum class NativeAction(val command: String, val timeoutSeconds: Long) {
  HEALTH("health", 50),
  ENABLE("enable", 600);

  companion object {
    fun parse(value: String?): NativeAction =
      entries.firstOrNull { it.command == value } ?: throw SetupFailure("UNSUPPORTED")
  }
}

/** Only this small, closed vocabulary may leave the SSH transport or be cached. */
internal object GuidedProtocol {
  private val code = Regex("[0-9A-HJKMNP-TV-Z]{8}")
  private val care = Regex("CARE1(?: (?:ok|failed|unknown)){4} (?:yes|no|unknown) " +
    "(?:on|off|busy|custom|failed|unknown) (?:ok|failed|unknown)")
  private val key = Regex("SHA256:[a-zA-Z0-9+/]{43}")

  fun fingerprint(value: String?): String =
    value?.takeIf(key::matches) ?: throw SetupFailure("KEY")

  fun report(value: String): String =
    value.takeIf(care::matches) ?: throw SetupFailure("CHECK")

  /** A missing or malformed optional report cannot consume an otherwise valid invitation. */
  fun receipt(output: String, domain: String, withCare: Boolean): Pair<String, String?> {
    val url = if (withCare) output.substringBefore('\n') else output
    val prefix = "https://$domain/pair#"
    if (!url.startsWith(prefix) || !code.matches(url.removePrefix(prefix))) throw SetupFailure("CLAIM")
    val report = if (withCare) output.substringAfter('\n', "").takeIf(care::matches) else null
    return url to report
  }
}

/** Older native installs saved only the URL. An independently verified key can fill that gap once. */
internal data class NativeCare(
  val fingerprint: String? = null,
  val port: Int? = null,
  val report: String? = null,
  val checkedAt: Long? = null
) {
  init {
    require((fingerprint == null) == (port == null))
    if (fingerprint != null) GuidedProtocol.fingerprint(fingerprint)
    if (port != null) require(port in 1..65535)
    require((report == null) == (checkedAt == null))
    if (report != null) {
      require(fingerprint != null && requireNotNull(checkedAt) > 0)
      GuidedProtocol.report(report)
    }
  }

  /** Persist this state before running the helper. A disconnect must not leave a stale green check. */
  fun pending(expected: String?, targetPort: Int): NativeCare {
    if (fingerprint != null && fingerprint != expected) throw SetupFailure("KEY")
    if (port != null && port != targetPort) throw SetupFailure("PROFILE")
    return NativeCare(GuidedProtocol.fingerprint(expected), targetPort)
  }

  fun checked(result: String?): NativeCare =
    if (result == null) this else copy(report = result, checkedAt = System.currentTimeMillis())
}
