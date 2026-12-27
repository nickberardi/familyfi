package expo.modules.familyfialerts

import android.content.Context
import android.text.format.DateFormat
import android.util.Base64
import com.getfamilyfi.words.FFWords
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject
import java.text.DateFormatSymbols
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

/**
 * Opens one alert from the household's server: decrypts what the push relay passed on with this
 * device's key, and writes its words and where a tap goes. A Kotlin port of familyfi's
 * `src/server/alerts/payload.ts` (reading side), `alertText` in `src/lib/alert-copy.ts` and
 * `alertDestination` in `src/lib/alert-registration.ts`, the same as the iOS extension's
 * AlertOpener.swift; tests/unit/alerts-contract.test.ts checks its words against familyfi's.
 * Its text comes from FFWords, in the language of the context it is given.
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
  /** The button an alert of a kind carries (familyfi's `alertActions`): it opens the alert's link, as a tap does. Its text is this entry's. */
  val ACTIONS = mapOf("device.new" to "alerts.actionAssign")

  /** What is shown when an alert cannot be opened; in FamilyFi Me (`me`), as its iOS strings say it (its plugins/with-alert-strings.js). */
  fun fallback(context: Context, me: Boolean): String =
    if (me) FFWords.text(context, "alerts.fallbackMe") else FFWords.text(context, "alerts.fallback")

  private val AAD = "familyfi-alert-v1".toByteArray(Charsets.UTF_8)

  /** An opened alert; `sound` is its raw resource name (`sound`), or null for the phone's default; `silent` for a kind in `SILENT_KINDS`, which posts nothing. */
  data class Opened(val id: String, val kind: String, val title: String, val body: String, val path: String, val sound: String? = null, val silent: Boolean = false)

  /** The alert, or null when it is not for this key, was changed on the way, or is a version or kind this app does not show (`me`: FamilyFi Me's kinds). */
  fun open(context: Context, ciphertext: String, key: ByteArray, me: Boolean = false): Opened? {
    val envelope = decrypt(ciphertext, key) ?: return null
    val version = envelope.optInt("v", 0)
    if (version < 1 || version > FORMAT) return null
    val id = envelope.optString("i").takeIf { it.isNotEmpty() } ?: return null
    val kind = envelope.optString("k")
    if (kind !in (if (me) ME_KINDS else KINDS)) return null
    if (kind in SILENT_KINDS) return Opened(id, kind, "", "", "/", silent = true)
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

  /** familyfi `alertText`, in the language of `context` and on the phone's clock (`hour12`). */
  fun text(context: Context, kind: String, data: JSONObject, now: Long = System.currentTimeMillis(), timeZone: TimeZone = TimeZone.getDefault(), hour12: Boolean = deviceHour12(context)): Pair<String, String>? = when (kind) {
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
      val minutes = positive(data.opt("m"))
      val length = minutes?.let { minutesText(context, it) }
      // When the length asked would end, from the window's start for one still to come. A yes gives less
      // once the block ends sooner, so the alert then leaves what it gives to the app.
      val start = (data.opt("w") as? Number)?.let { it.toLong() * 1000 } ?: now
      val back = maxOf(start, now) + (minutes ?: 0) * 60_000L
      val end = (data.opt("e") as? Number)?.let { it.toLong() * 1000 }
      val answer = FFWords.text(context, "alerts.openToAnswer")
      if (data.opt("a") == "pause") {
        askedToUnblock(context, name, thing, length) to
          (if (length != null && (end == null || back < end)) yesUnblocks(context, name, thing, length) else answer)
      } else {
        val rule = trimmed(data.opt("r"))
        askedForMore(context, name, thing, minutes?.let { lengthText(context, it) }) to
          (if (length != null && rule != null && (end == null || back <= end)) yesLifts(context, name, thing, rule, length) else answer)
      }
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
    "me.routine" -> {
      // `r` names the first rule refused (older servers leave it out); the child's Screen Time card lists them all.
      val phone = trimmed(data.opt("p"))
      val child = trimmed(data.opt("n"))
      val rule = trimmed(data.opt("r"))
      val title = if (phone != null) FFWords.text(context, "alerts.ruleNotStarted", phone) else FFWords.text(context, "alerts.ruleNotStartedUnnamed")
      val body = when {
        rule != null -> if (child != null) FFWords.text(context, "alerts.ruleNotStartedRuleBody", rule, child) else FFWords.text(context, "alerts.ruleNotStartedRuleUnnamedBody", rule)
        else -> if (child != null) FFWords.text(context, "alerts.ruleNotStartedBody", child) else FFWords.text(context, "alerts.ruleNotStartedUnnamedBody")
      }
      title to body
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
      // To the child who asked, in FamilyFi Me.
      val by = trimmed(data.opt("b"))
      if (data.opt("a") == "no") {
        val title = if (by != null) FFWords.text(context, "alerts.answeredNo", by) else FFWords.text(context, "alerts.answeredNoUnnamed")
        title to FFWords.text(context, "alerts.answeredNoBody")
      } else {
        val title = if (by != null) FFWords.text(context, "alerts.answeredYes", by) else FFWords.text(context, "alerts.answeredYesUnnamed")
        title to (yesText(context, data, now, timeZone, hour12) ?: FFWords.text(context, "alerts.answeredYesBody"))
      }
    }
    "sync.down" -> FFWords.text(context, "alerts.gatewayDown") to FFWords.text(context, "alerts.gatewayDownBody")
    "sync.up" -> FFWords.text(context, "alerts.gatewayBack") to FFWords.text(context, "alerts.gatewayBackBody")
    else -> null
  }

  /**
   * familyfi `yesText`: what a yes gave the child, or null when the push doesn't say (`u` missing: an
   * older server, or one that couldn't tell), or its end is past or a week or more away. Android
   * blocks no apps itself, so it never sends the child to the app to use them.
   */
  fun yesText(context: Context, data: JSONObject, now: Long, timeZone: TimeZone, hour12: Boolean): String? {
    val end = data.opt("u")
    // JSON's null is a yes with no end, not a missing one.
    val until = if (end === JSONObject.NULL) null else untilText(context, ((end as? Number) ?: return null).toLong() * 1000, now, timeZone, hour12) ?: return null
    val thing = trimmed(data.opt("t"))
    val rule = trimmed(data.opt("r"))
    return when {
      rule != null && thing != null ->
        if (until != null) FFWords.text(context, "alerts.answeredOffOn", rule, thing, until) else FFWords.text(context, "alerts.answeredOffOnNoEnd", rule, thing)
      rule != null ->
        if (until != null) FFWords.text(context, "alerts.answeredOff", rule, until) else FFWords.text(context, "alerts.answeredOffNoEnd", rule)
      thing != null ->
        if (until != null) FFWords.text(context, "alerts.answeredThingUnblocked", thing, until) else FFWords.text(context, "alerts.answeredThingUnblockedNoEnd", thing)
      else ->
        if (until != null) FFWords.text(context, "alerts.answeredUnblocked", until) else FFWords.text(context, "alerts.answeredUnblockedNoEnd")
    }
  }

  /**
   * familyfi `untilText`: "until 9:30 PM", "until tomorrow at 7:00 AM", "until Monday at 5:00 PM",
   * or "bis Montag um 17:00": the weekday in the text's language, the time on the phone's clock.
   */
  fun untilText(context: Context, until: Long, now: Long, timeZone: TimeZone, hour12: Boolean = deviceHour12(context)): String? {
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
    val ahead = day(until) - day(now)
    if (ahead > 6) return null
    val local = Calendar.getInstance(timeZone, Locale.US).apply { timeInMillis = until }
    val time = clockText(context, local.get(Calendar.HOUR_OF_DAY), local.get(Calendar.MINUTE), hour12)
    return when (ahead) {
      0L -> FFWords.text(context, "alerts.untilToday", time)
      1L -> FFWords.text(context, "alerts.untilTomorrow", time)
      else -> {
        val weekdays = DateFormatSymbols.getInstance(Locale.forLanguageTag(FFWords.language(context))).weekdays
        FFWords.text(context, "alerts.untilWeekday", weekdays[local.get(Calendar.DAY_OF_WEEK)], time)
      }
    }
  }

  /** Whether the phone writes times as "9:00 PM": its own setting, whatever its language. */
  private fun deviceHour12(context: Context): Boolean = !DateFormat.is24HourFormat(context)

  /** familyfi `formatClock`: "9:30 PM", or "21:30" on a 24-hour clock. */
  private fun clockText(context: Context, hour: Int, minute: Int, hour12: Boolean): String {
    val minutes = minute.toString().padStart(2, '0')
    if (!hour12) return "${hour.toString().padStart(2, '0')}:$minutes"
    return FFWords.text(context, if (hour >= 12) "time.pm" else "time.am", "${if (hour % 12 == 0) 12 else hour % 12}:$minutes")
  }

  /** "Emma asked to unblock TV for 2 hours", or to be unblocked with no Thing named. */
  private fun askedToUnblock(context: Context, name: String?, thing: String?, length: String?): String = when {
    thing != null && name != null ->
      if (length != null) FFWords.text(context, "alerts.askUnblockFor", name, thing, length) else FFWords.text(context, "alerts.askUnblock", name, thing)
    thing != null ->
      if (length != null) FFWords.text(context, "alerts.askUnblockUnnamedFor", thing, length) else FFWords.text(context, "alerts.askUnblockUnnamed", thing)
    name != null ->
      if (length != null) FFWords.text(context, "alerts.askUnpauseFor", name, length) else FFWords.text(context, "alerts.askUnpause", name)
    else ->
      if (length != null) FFWords.text(context, "alerts.askUnpauseUnnamedFor", length) else FFWords.text(context, "alerts.askUnpauseUnnamed")
  }

  /** "Emma asked for 30 more minutes on TV", or for more time: `length` is `lengthText`'s. */
  private fun askedForMore(context: Context, name: String?, thing: String?, length: String?): String = when {
    thing != null && name != null ->
      if (length != null) FFWords.text(context, "alerts.askMoreOnFor", name, length, thing) else FFWords.text(context, "alerts.askMoreOn", name, thing)
    thing != null ->
      if (length != null) FFWords.text(context, "alerts.askMoreUnnamedOnFor", length, thing) else FFWords.text(context, "alerts.askMoreUnnamedOn", thing)
    name != null ->
      if (length != null) FFWords.text(context, "alerts.askMoreFor", name, length) else FFWords.text(context, "alerts.askMore", name)
    else ->
      if (length != null) FFWords.text(context, "alerts.askMoreUnnamedFor", length) else FFWords.text(context, "alerts.askMoreUnnamed")
  }

  /** familyfi `yesUnblocks`: "Yes unblocks TV for 2 hours.", or the child's own internet. */
  private fun yesUnblocks(context: Context, name: String?, thing: String?, length: String): String = when {
    thing != null -> FFWords.text(context, "alerts.cardYesUnblocks", thing, length)
    name != null -> FFWords.text(context, "alerts.cardYesUnpauses", name, length)
    else -> FFWords.text(context, "alerts.cardYesUnpausesUnnamed", length)
  }

  /** familyfi `yesLiftsFor`: "Yes lifts all of Bedtime for Emma for 30 minutes.", "… on Den TV for 30 minutes." */
  private fun yesLifts(context: Context, name: String?, thing: String?, rule: String, length: String): String = when {
    thing != null -> FFWords.text(context, "alerts.askYesLifts", rule, thing, length)
    name != null -> FFWords.text(context, "alerts.askYesLiftsFor", rule, name, length)
    else -> FFWords.text(context, "alerts.askYesLiftsForUnnamed", rule, length)
  }

  /** familyfi `minutesText`: "30 minutes", "1 hour", "1 hour 30 minutes". */
  fun minutesText(context: Context, minutes: Int): String {
    val hours = minutes / 60
    val rest = minutes % 60
    val h = if (hours > 0) FFWords.text(context, "lengths.hours", hours) else ""
    val m = if (rest > 0) FFWords.text(context, "lengths.minutes", rest) else ""
    return if (h.isEmpty() || m.isEmpty()) h + m else FFWords.text(context, "lengths.hoursAndMinutes", h, m)
  }

  /** familyfi `lengthText`: "30 more minutes", "1 more hour", "1 hour 30 minutes more". */
  fun lengthText(context: Context, minutes: Int): String {
    val hours = minutes / 60
    val rest = minutes % 60
    if (hours == 0) return FFWords.text(context, "lengths.moreMinutes", rest)
    if (rest == 0) return FFWords.text(context, "lengths.moreHours", hours)
    return FFWords.text(context, "lengths.moreHoursAndMinutes", FFWords.text(context, "lengths.hours", hours), FFWords.text(context, "lengths.minutes", rest))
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

  private fun positive(value: Any?): Int? = (value as? Int)?.takeIf { it > 0 }

  private fun trimmed(value: Any?): String? = (value as? String)?.trim()?.takeIf { it.isNotEmpty() }
}
