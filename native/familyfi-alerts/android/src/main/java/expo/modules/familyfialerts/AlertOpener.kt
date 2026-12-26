package expo.modules.familyfialerts

import android.content.Context
import android.util.Base64
import com.getfamilyfi.words.FFWords
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject

/**
 * Opens one alert from the household's server: decrypts what the push relay passed on with this
 * device's key, and writes its words and where a tap goes. A Kotlin port of familyfi's
 * `src/server/alerts/payload.ts` (reading side), `alertText` in `src/lib/alert-copy.ts` and
 * `alertDestination` in `src/lib/alert-registration.ts`, the same as the iOS extension's
 * AlertOpener.swift; tests/unit/alerts-contract.test.ts checks its words against familyfi's.
 * Its text comes from FFWords, in the language of the context it is given.
 * FamilyFi Me's one kind (`ME_KINDS`, `ask.answered`) is checked by FamilyFi Me's own
 * tests/unit/alerts-contract.test.ts.
 */
object AlertOpener {
  /** The envelope versions this build reads. */
  const val FORMAT = 1
  /** The kinds FamilyFi shows; the server sends no other (the app registers this list). */
  val KINDS = setOf("device.new", "sync.down", "sync.up", "ask.new", "me.protection", "me.quiet", "gateway.changed", "checkup.problem", "update.ready", "update.installed")
  /** FamilyFi Me's one kind, a parent's answer to the child's ask (familyfi's `ME_ALERT_KINDS`). */
  val ME_KINDS = setOf("ask.answered")
  /** The button an alert of a kind carries (familyfi's `alertActions`): it opens the alert's link, as a tap does. Its text is this entry's. */
  val ACTIONS = mapOf("device.new" to "alerts.actionAssign")

  /** What is shown when an alert cannot be opened; in FamilyFi Me (`me`), as its iOS strings say it (its plugins/with-alert-strings.js). */
  fun fallback(context: Context, me: Boolean): String =
    if (me) FFWords.text(context, "alerts.fallbackMe") else FFWords.text(context, "alerts.fallback")

  private val AAD = "familyfi-alert-v1".toByteArray(Charsets.UTF_8)

  /** An opened alert; `sound` is its raw resource name (`sound`), or null for the phone's default. */
  data class Opened(val id: String, val kind: String, val title: String, val body: String, val path: String, val sound: String? = null)

  /** The alert, or null when it is not for this key, was changed on the way, or is a version or kind this app does not show (`me`: FamilyFi Me's kinds). */
  fun open(context: Context, ciphertext: String, key: ByteArray, me: Boolean = false): Opened? {
    val envelope = decrypt(ciphertext, key) ?: return null
    val version = envelope.optInt("v", 0)
    if (version < 1 || version > FORMAT) return null
    val id = envelope.optString("i").takeIf { it.isNotEmpty() } ?: return null
    val kind = envelope.optString("k")
    if (kind !in (if (me) ME_KINDS else KINDS)) return null
    val data = envelope.optJSONObject("d") ?: JSONObject()
    val (title, body) = text(context, kind, data) ?: return null
    return Opened(id, kind, title, body, destination(kind, data), sound(kind, data))
  }

  /**
   * familyfi `alertSound` as the raw resource it plays (`ALERT_SOUND_FILES`): a child's ask, and a
   * parent's yes or no; null for every other kind, and for an answer it can't read.
   */
  fun sound(kind: String, data: JSONObject): String? = when (kind) {
    "ask.new" -> "familyfi_ask"
    "ask.answered" -> when (data.opt("a")) {
      "yes" -> "familyfi_me_yes"
      "no" -> "familyfi_me_no"
      else -> null
    }
    else -> null
  }

  fun decrypt(ciphertext: String, key: ByteArray): JSONObject? = runCatching {
    if (key.size != 32) return null
    val sealed = Base64.decode(ciphertext, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
    if (sealed.size <= 1 + 12 + 16 || sealed[0].toInt() != 1) return null
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, sealed, 1, 12)) // not shown: the cipher's name
    cipher.updateAAD(AAD)
    JSONObject(String(cipher.doFinal(sealed, 13, sealed.size - 13), Charsets.UTF_8))
  }.getOrNull()

  /** familyfi `alertText`, in the language of `context`. */
  fun text(context: Context, kind: String, data: JSONObject): Pair<String, String>? = when (kind) {
    "device.new" -> {
      val count = positive(data.opt("n")) ?: 1
      val name = trimmed(data.opt("h"))
      when {
        count > 1 -> FFWords.text(context, "alerts.newDevices") to FFWords.text(context, "alerts.newDevicesBody", count)
        name != null -> FFWords.text(context, "alerts.newDevice") to FFWords.text(context, "alerts.newDeviceNamed", name)
        else -> FFWords.text(context, "alerts.newDevice") to FFWords.text(context, "alerts.newDeviceUnnamed")
      }
    }
    "ask.new" -> {
      val name = trimmed(data.opt("n"))
      // On a shared Thing: what the child asked to use.
      val thing = trimmed(data.opt("t"))
      val length = positive(data.opt("m"))?.let { minutesText(context, it) }
      if (data.opt("a") == "pause") unpauseTitle(context, name, thing, length) to FFWords.text(context, "alerts.openToAnswer")
      else moreTimeTitle(context, name, thing) to moreTimeBody(context, trimmed(data.opt("r")), length)
    }
    "me.protection" -> {
      val phone = trimmed(data.opt("p"))
      val title = if (phone != null) FFWords.text(context, "alerts.screenTimeOff", phone) else FFWords.text(context, "alerts.screenTimeOffUnnamed")
      title to FFWords.text(context, "alerts.screenTimeOffBody")
    }
    "me.quiet" -> {
      val phone = trimmed(data.opt("p"))
      val title = if (phone != null) FFWords.text(context, "alerts.phoneQuiet", phone) else FFWords.text(context, "alerts.phoneQuietUnnamed")
      title to FFWords.text(context, "alerts.phoneQuietBody")
    }
    "gateway.changed" -> {
      val rule = trimmed(data.opt("r"))
      val body = if (rule != null) FFWords.text(context, "alerts.ruleChangedBody", rule) else FFWords.text(context, "alerts.ruleChangedUnnamedBody")
      FFWords.text(context, "alerts.ruleChanged") to body
    }
    "checkup.problem" -> {
      val count = positive(data.opt("n")) ?: 1
      if (count > 1) FFWords.text(context, "alerts.checkupProblems", count) to FFWords.text(context, "alerts.checkupProblemsBody")
      else FFWords.text(context, "alerts.checkupProblem") to FFWords.text(context, "alerts.checkupProblemBody")
    }
    "update.ready" -> {
      val version = trimmed(data.opt("v"))
      val body = if (version != null) FFWords.text(context, "alerts.updateReadyBody", version) else FFWords.text(context, "alerts.updateReadyUnnamedBody")
      FFWords.text(context, "alerts.updateReady") to body
    }
    "update.installed" -> {
      val version = trimmed(data.opt("v"))
      val body = if (version != null) FFWords.text(context, "alerts.updateInstalledBody", version) else FFWords.text(context, "alerts.updateInstalledUnnamedBody")
      FFWords.text(context, "alerts.updateInstalled") to body
    }
    "ask.answered" -> {
      // To the child who asked, in FamilyFi Me. Names no rule and no length: a yes may lift one rule
      // of several, for more or less than asked.
      val by = trimmed(data.opt("b"))
      if (data.opt("a") == "no") {
        val title = if (by != null) FFWords.text(context, "alerts.answeredNo", by) else FFWords.text(context, "alerts.answeredNoUnnamed")
        title to FFWords.text(context, "alerts.answeredNoBody")
      } else {
        val title = if (by != null) FFWords.text(context, "alerts.answeredYes", by) else FFWords.text(context, "alerts.answeredYesUnnamed")
        title to FFWords.text(context, "alerts.answeredYesBody")
      }
    }
    "sync.down" -> FFWords.text(context, "alerts.gatewayDown") to FFWords.text(context, "alerts.gatewayDownBody")
    "sync.up" -> FFWords.text(context, "alerts.gatewayBack") to FFWords.text(context, "alerts.gatewayBackBody")
    else -> null
  }

  /** "Emma asked to unblock the TV for 1 hour", or to be unpaused with no Thing named. */
  private fun unpauseTitle(context: Context, name: String?, thing: String?, length: String?): String = when {
    thing != null && name != null ->
      if (length != null) FFWords.text(context, "alerts.askUnblockFor", name, thing, length) else FFWords.text(context, "alerts.askUnblock", name, thing)
    thing != null ->
      if (length != null) FFWords.text(context, "alerts.askUnblockUnnamedFor", thing, length) else FFWords.text(context, "alerts.askUnblockUnnamed", thing)
    name != null ->
      if (length != null) FFWords.text(context, "alerts.askUnpauseFor", name, length) else FFWords.text(context, "alerts.askUnpause", name)
    else ->
      if (length != null) FFWords.text(context, "alerts.askUnpauseUnnamedFor", length) else FFWords.text(context, "alerts.askUnpauseUnnamed")
  }

  private fun moreTimeTitle(context: Context, name: String?, thing: String?): String = when {
    name != null -> if (thing != null) FFWords.text(context, "alerts.askMoreOn", name, thing) else FFWords.text(context, "alerts.askMore", name)
    else -> if (thing != null) FFWords.text(context, "alerts.askMoreUnnamedOn", thing) else FFWords.text(context, "alerts.askMoreUnnamed")
  }

  /** Time off the rule's block, never "of" it: the child wants out of Bedtime, not more of it. */
  private fun moreTimeBody(context: Context, rule: String?, length: String?): String = when {
    length != null && rule != null -> FFWords.text(context, "alerts.askLengthOffRule", length, rule)
    rule != null -> FFWords.text(context, "alerts.askTimeOffRule", rule)
    length != null -> FFWords.text(context, "alerts.askLengthMore", length)
    else -> FFWords.text(context, "alerts.openToAnswer")
  }

  /** familyfi `minutesText`: "30 minutes", "1 hour", "1 hour 30 minutes". */
  fun minutesText(context: Context, minutes: Int): String {
    val hours = minutes / 60
    val rest = minutes % 60
    val h = if (hours > 0) FFWords.text(context, "lengths.hours", hours) else ""
    val m = if (rest > 0) FFWords.text(context, "lengths.minutes", rest) else ""
    return if (h.isEmpty() || m.isEmpty()) h + m else FFWords.text(context, "lengths.hoursAndMinutes", h, m)
  }

  /** familyfi `alertDestination` as the app's route (`appHref`); FamilyFi Me's answer, like any kind FamilyFi does not show, opens the app's first screen: new devices in Unassigned, a child's ask and news of a child's phone on their group, gateway trouble on Sync, Checkup and Update under More. */
  fun destination(kind: String, data: JSONObject = JSONObject()): String = when {
    kind !in KINDS -> "/"
    kind == "device.new" -> "/devices?filter=loose"
    // A child's ask on a shared Thing opens that Thing.
    kind == "ask.new" && trimmed(data.opt("t")) != null -> (data.opt("g") as? String)?.takeIf { it.isNotEmpty() }?.let { "/things/${uriComponent(it)}" } ?: "/things"
    kind == "ask.new" || kind == "me.protection" || kind == "me.quiet" -> (data.opt("g") as? String)?.takeIf { it.isNotEmpty() }?.let { "/family/${uriComponent(it)}" } ?: "/family"
    // A changed rule or a Checkup problem on Checkup, FamilyFi's updates on Update, both under More.
    kind == "gateway.changed" || kind == "checkup.problem" -> "/more/checkup"
    kind == "update.ready" || kind == "update.installed" -> "/more/update"
    else -> "/more/sync"
  }

  /** JavaScript's `encodeURIComponent`. */
  private fun uriComponent(text: String): String = buildString {
    for (byte in text.toByteArray(Charsets.UTF_8)) {
      val c = byte.toInt() and 0xff
      if (c < 0x80 && (c.toChar().isLetterOrDigit() || c.toChar() in "-_.!~*'()")) append(c.toChar())
      else append('%').append("%02X".format(c))
    }
  }

  private fun positive(value: Any?): Int? = (value as? Int)?.takeIf { it > 0 }

  private fun trimmed(value: Any?): String? = (value as? String)?.trim()?.takeIf { it.isNotEmpty() }
}
