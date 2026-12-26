package expo.modules.familyfialerts

import android.content.res.Resources
import android.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Opens one alert from the household's server: decrypts what the push relay passed on with this
 * device's key, and writes its words and where a tap goes. A Kotlin port of familyfi's
 * `src/server/alerts/payload.ts` (reading side), `alertText` in `src/lib/alert-copy.ts` and
 * `alertDestination` in `src/lib/alert-registration.ts`, the same as the iOS extension's
 * AlertOpener.swift; tests/unit/alerts-contract.test.ts checks its words against familyfi's.
 * Lengths of time come from familyfi_words.xml, which familyfi's scripts/i18n/render.mjs writes.
 * FamilyFi Me's kinds (`ME_KINDS`) are checked by FamilyFi Me's own tests/unit/alerts-contract.test.ts.
 */
object AlertOpener {
  /** The envelope versions this build reads. */
  const val FORMAT = 1
  /** The kinds FamilyFi shows; the server sends no other (the app registers this list). */
  val KINDS = setOf("device.new", "sync.down", "sync.up", "ask.new", "me.protection", "me.quiet", "me.routine", "gateway.changed", "checkup.problem", "update.ready", "update.installed")
  /** FamilyFi Me's kinds, a parent's answer to the child's ask and its routine changing (familyfi's `ME_ALERT_KINDS`). */
  val ME_KINDS = setOf("ask.answered", "routine.changed")
  /**
   * Kinds this module opens but never shows: `routine.changed` is for Screen Time, which Android
   * doesn't have, so it is dropped without a notification (never the fallback line).
   */
  val SILENT_KINDS = setOf("routine.changed")
  /** The button an alert of a kind carries (familyfi's `ALERT_ACTIONS`): it opens the alert's link, as a tap does. */
  val ACTIONS = mapOf("device.new" to "Assign")
  /** What is shown when an alert cannot be opened. */
  const val FALLBACK = "Something in FamilyFi needs your attention."
  /** The same in FamilyFi Me, as its iOS strings say (FamilyFi Me's plugins/with-alert-strings.js). */
  const val ME_FALLBACK = "There's news in FamilyFi Me."

  private val AAD = "familyfi-alert-v1".toByteArray(Charsets.UTF_8)

  /** An opened alert; `sound` is its raw resource name (`sound`), or null for the phone's default; `silent` for a kind in `SILENT_KINDS`, which posts nothing. */
  data class Opened(val id: String, val kind: String, val title: String, val body: String, val path: String, val sound: String? = null, val silent: Boolean = false)

  /** The alert, or null when it is not for this key, was changed on the way, or is a version or kind this app does not show (`me`: FamilyFi Me's kinds). */
  fun open(resources: Resources, ciphertext: String, key: ByteArray, me: Boolean = false): Opened? {
    val envelope = decrypt(ciphertext, key) ?: return null
    val version = envelope.optInt("v", 0)
    if (version < 1 || version > FORMAT) return null
    val id = envelope.optString("i").takeIf { it.isNotEmpty() } ?: return null
    val kind = envelope.optString("k")
    if (kind !in (if (me) ME_KINDS else KINDS)) return null
    if (kind in SILENT_KINDS) return Opened(id, kind, "", "", "/", silent = true)
    val data = envelope.optJSONObject("d") ?: JSONObject()
    val (title, body) = text(resources, kind, data) ?: return null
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
    cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, sealed, 1, 12))
    cipher.updateAAD(AAD)
    JSONObject(String(cipher.doFinal(sealed, 13, sealed.size - 13), Charsets.UTF_8))
  }.getOrNull()

  /** familyfi `alertText`. `resources` must be set to the text's language, as `wordResources` does, or plurals follow the phone's. */
  fun text(resources: Resources, kind: String, data: JSONObject, now: Long = System.currentTimeMillis(), timeZone: TimeZone = TimeZone.getDefault()): Pair<String, String>? = when (kind) {
    "device.new" -> {
      val n = data.opt("n")
      val count = if (n is Int && n > 0) n else 1
      val name = (data.opt("h") as? String)?.trim()?.takeIf { it.isNotEmpty() }
      when {
        count > 1 -> "New devices" to "$count new devices are waiting in Unassigned."
        name != null -> "New device" to "$name is waiting in Unassigned."
        else -> "New device" to "A new device is waiting in Unassigned."
      }
    }
    "ask.new" -> {
      val who = trimmed(data.opt("n")) ?: "Your child"
      // On a shared Thing: what the child asked to use.
      val thing = trimmed(data.opt("t"))
      val them = trimmed(data.opt("n")) ?: "your child"
      val minutes = (data.opt("m") as? Int)?.takeIf { it > 0 }
      // When the length asked would end, from the window's start for one still to come. A yes gives less
      // once the block ends sooner, so the alert then leaves what it gives to the app.
      val start = (data.opt("w") as? Number)?.let { it.toLong() * 1000 } ?: now
      val back = maxOf(start, now) + (minutes ?: 0) * 60_000L
      val end = (data.opt("e") as? Number)?.let { it.toLong() * 1000 }
      val answer = "Open FamilyFi to answer."
      if (data.opt("a") == "pause") {
        val title = if (thing != null) "$who asked to unblock $thing" else "$who asked to be unblocked"
        if (minutes == null) title to answer
        else {
          val length = minutesText(resources, minutes)
          val whom = thing ?: them
          "$title for $length" to (if (end == null || back < end) "Yes unblocks $whom for $length." else answer)
        }
      } else {
        val rule = trimmed(data.opt("r"))
        val asked = if (minutes != null) lengthText(minutes) else "more time"
        val title = if (thing != null) "$who asked for $asked on $thing" else "$who asked for $asked"
        val length = minutesText(resources, minutes ?: 0)
        val body = when {
          minutes == null || rule == null || (end != null && back > end) -> answer
          thing != null -> "Yes lifts all of $rule on $thing for $length."
          else -> "Yes lifts all of $rule for $them for $length."
        }
        title to body
      }
    }
    "me.protection" -> {
      val body = "Allow FamilyFi Me in Screen Time on that phone so it can block apps."
      val phone = trimmed(data.opt("p"))
      if (phone != null) "Screen Time is off on $phone" to body else "Screen Time is off on a FamilyFi Me phone" to body
    }
    "me.quiet" -> {
      val body = "It hasn't reached FamilyFi for a day. It may be off or offline."
      val phone = trimmed(data.opt("p"))
      if (phone != null) "$phone isn't checking in" to body else "A FamilyFi Me phone isn't checking in" to body
    }
    "me.routine" -> {
      // `r` names the first rule refused (older servers leave it out); the child's Screen Time card lists them all.
      val phone = trimmed(data.opt("p"))
      val child = trimmed(data.opt("n"))
      val rule = trimmed(data.opt("r"))
      val open = if (child != null) "Open $child’s page to see why." else "Open FamilyFi to see why."
      val body = if (rule != null) "Screen Time didn’t start $rule. $open" else open
      if (phone != null) "A rule didn’t start on $phone" to body else "A rule didn’t start on a FamilyFi Me phone" to body
    }
    "gateway.changed" -> {
      val rule = trimmed(data.opt("r"))
      val body = if (rule != null) "Checkup shows what someone changed in $rule." else "Checkup shows what someone changed in one of your rules."
      "Rule changed in UniFi" to body
    }
    "checkup.problem" -> {
      val n = data.opt("n")
      val count = if (n is Int && n > 0) n else 1
      if (count > 1) "Checkup found $count problems" to "Open Checkup to fix them." else "Checkup found a problem" to "Open Checkup to fix it."
    }
    "update.ready" -> {
      val version = trimmed(data.opt("v"))
      "FamilyFi update ready" to (if (version != null) "FamilyFi $version is ready to install." else "A FamilyFi update is ready to install.")
    }
    "update.installed" -> {
      val version = trimmed(data.opt("v"))
      "FamilyFi updated" to (if (version != null) "FamilyFi is now on $version." else "FamilyFi installed its update.")
    }
    "ask.answered" -> {
      // To the child who asked, in FamilyFi Me.
      val by = trimmed(data.opt("b"))
      if (data.opt("a") == "no") (if (by != null) "$by said not this time" else "Not this time") to "Open FamilyFi Me to see when you can ask again."
      else (if (by != null) "$by said yes" else "You got a yes") to (yesText(data, now, timeZone) ?: "Open FamilyFi Me to see how long.")
    }
    "sync.down" -> "Can't reach your gateway" to "Your rules may not apply until FamilyFi reaches it again."
    "sync.up" -> "Gateway reached" to "FamilyFi can reach your gateway again."
    else -> null
  }

  /**
   * familyfi `yesText`: what a yes gave the child, or null when the push doesn't say (`u` missing: an
   * older server, or one that couldn't tell), or its end is past or a week or more away. Android
   * blocks no apps itself, so it never sends the child to the app to use them.
   */
  fun yesText(data: JSONObject, now: Long, timeZone: TimeZone): String? {
    val end = data.opt("u")
    // JSON's null is a yes with no end, not a missing one.
    val until = if (end === JSONObject.NULL) null else untilText(((end as? Number) ?: return null).toLong() * 1000, now, timeZone) ?: return null
    val whenText = if (until != null) " $until" else ""
    val thing = trimmed(data.opt("t"))
    val rule = trimmed(data.opt("r"))
    if (rule != null) return "$rule is off${if (thing != null) " on $thing" else ""}${if (until == null) " for now" else whenText}."
    return "${if (thing != null) "$thing is" else "You're"} unblocked$whenText."
  }

  /** familyfi `untilText`: "until 9:30 PM", "until tomorrow at 7:00 AM", "until Monday at 5:00 PM". */
  fun untilText(until: Long, now: Long, timeZone: TimeZone): String? {
    if (until <= now) return null
    // The calendar day in the zone, counted in UTC so a clock change never shortens one.
    fun day(at: Long): Long {
      val local = Calendar.getInstance(timeZone, Locale.US).apply { timeInMillis = at }
      return Calendar.getInstance(TimeZone.getTimeZone("UTC"), Locale.US).run {
        clear()
        set(local.get(Calendar.YEAR), local.get(Calendar.MONTH), local.get(Calendar.DAY_OF_MONTH))
        timeInMillis / 86_400_000L
      }
    }
    fun format(pattern: String) = SimpleDateFormat(pattern, Locale.US).apply { this.timeZone = timeZone }.format(Date(until))
    val ahead = day(until) - day(now)
    if (ahead > 6) return null
    // A plain space before AM or PM, whatever this Android's locale data puts there.
    val time = format("h:mm a").replace('\u202F', ' ').replace('\u00A0', ' ')
    return when (ahead) {
      0L -> "until $time"
      1L -> "until tomorrow at $time"
      else -> "until ${format("EEEE")} at $time"
    }
  }

  /** familyfi `minutesText`: "30 minutes", "1 hour", "1 hour 30 minutes". */
  fun minutesText(resources: Resources, minutes: Int): String {
    val hours = minutes / 60
    val rest = minutes % 60
    val h = if (hours > 0) resources.getQuantityString(R.plurals.familyfi_lengths_hours, hours, hours) else ""
    val m = if (rest > 0) resources.getQuantityString(R.plurals.familyfi_lengths_minutes, rest, rest) else ""
    return if (h.isEmpty() || m.isEmpty()) h + m else resources.getString(R.string.familyfi_lengths_hoursAndMinutes, h, m)
  }

  /** familyfi `lengthText`: "30 more minutes", "1 more hour", "1 hour 30 minutes more". */
  fun lengthText(minutes: Int): String {
    val hours = minutes / 60
    val rest = minutes % 60
    val restWord = if (rest == 1) "minute" else "minutes"
    if (hours == 0) return "$rest more $restWord"
    if (rest == 0) return if (hours == 1) "1 more hour" else "$hours more hours"
    return "$hours ${if (hours == 1) "hour" else "hours"} $rest $restWord more"
  }

  /** familyfi `alertDestination` as the app's route (`appHref`); FamilyFi Me's answer, like any kind FamilyFi does not show, opens the app's first screen: new devices in Unassigned, a child's ask and news of a child's phone on their group, gateway trouble on Sync, Checkup and Update under More. */
  fun destination(kind: String, data: JSONObject = JSONObject()): String = when {
    kind !in KINDS -> "/"
    kind == "device.new" -> "/devices?filter=loose"
    // A child's ask on a shared Thing opens that Thing.
    kind == "ask.new" && trimmed(data.opt("t")) != null -> (data.opt("g") as? String)?.takeIf { it.isNotEmpty() }?.let { "/things/${uriComponent(it)}" } ?: "/things"
    kind == "ask.new" || kind == "me.protection" || kind == "me.quiet" || kind == "me.routine" -> (data.opt("g") as? String)?.takeIf { it.isNotEmpty() }?.let { "/family/${uriComponent(it)}" } ?: "/family"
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

  private fun trimmed(value: Any?): String? = (value as? String)?.trim()?.takeIf { it.isNotEmpty() }
}
