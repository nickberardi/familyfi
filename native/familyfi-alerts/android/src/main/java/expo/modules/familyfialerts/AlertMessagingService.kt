package expo.modules.familyfialerts

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.content.res.Resources
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import java.util.Locale

/**
 * Shows each alert from the household's server. The push relay passes on only the ciphertext (`c`);
 * this opens it with the key kept on this device (AlertKeyStore) and posts the notification, whose
 * tap opens the app's own link. It holds no session and calls nothing. A Wear OS watch shows what
 * the phone posts. Both apps link it: FamilyFi (`com.getfamilyfi`) and FamilyFi Me
 * (`com.getfamilyfi.me`), each with its own name, scheme and channel words. A child's ask, and a
 * parent's answer, post to channels of their own with their sound (familyfi `alertSound`): Android
 * fixes a channel's sound when it is made, so the sound switch picks a quiet channel instead.
 */
class AlertMessagingService : FirebaseMessagingService() {
  override fun onMessageReceived(message: RemoteMessage) {
    val ciphertext = message.data["c"] ?: return
    val key = AlertKeyStore.read(this) ?: return
    val alert = AlertOpener.open(wordResources(this), ciphertext, key, isMe(this))
    // A kind for Screen Time alone (FamilyFi Me's routine.changed): nothing to show on Android.
    if (alert?.silent == true) return
    post(this, alert)
  }

  /** Google changed this app's token: the app sends its token to its server each time it opens. */
  override fun onNewToken(token: String) {}

  companion object {
    const val CHANNEL = "alerts"

    /** Where the sound switch is kept (familyfi `ALERT_SOUND_SETTING`): on until turned off. */
    private const val PREFERENCES = "familyfi-alerts"
    private const val SOUND_SETTING = "alertSound"

    fun soundOn(context: Context): Boolean =
      context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).getBoolean(SOUND_SETTING, true)

    fun setSoundOn(context: Context, on: Boolean) {
      context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).edit().putBoolean(SOUND_SETTING, on).apply()
    }

    /**
     * The channel an alert posts to: its sound's own, a quiet one while the sound is off or for an
     * answer it can't read (never the default sound of `alerts`), or `alerts` for every other kind.
     */
    fun channelFor(alert: AlertOpener.Opened?, soundOn: Boolean): String {
      val sound = alert?.sound ?: return if (alert?.kind == "ask.answered") "answers-quiet" else CHANNEL
      val ask = sound == "familyfi_ask"
      return when {
        !soundOn -> if (ask) "asks-quiet" else "answers-quiet"
        ask -> "asks"
        sound == "familyfi_me_yes" -> "answers-yes"
        else -> "answers-no"
      }
    }

    fun post(context: Context, alert: AlertOpener.Opened?) {
      val manager = NotificationManagerCompat.from(context)
      if (!manager.areNotificationsEnabled()) return
      val channel = channelFor(alert, soundOn(context))
      ensureChannel(context, channel)
      val me = isMe(context)
      val title = alert?.title ?: if (me) "FamilyFi Me" else "FamilyFi"
      val body = alert?.body ?: if (me) AlertOpener.ME_FALLBACK else AlertOpener.FALLBACK
      val builder = NotificationCompat.Builder(context, channel)
        .setSmallIcon(android.R.drawable.stat_notify_more)
        .setContentTitle(title)
        .setContentText(body)
        .setStyle(NotificationCompat.BigTextStyle().bigText(body))
        .setAutoCancel(true)
        // An alert delivered twice replaces itself without sounding again.
        .setOnlyAlertOnce(true)
        .setContentIntent(link(context, alert?.path ?: "/", (alert?.id ?: "alert").hashCode()))
      // Its button opens the app where a tap does (Assign opens Unassigned); nothing acts from outside the app.
      AlertOpener.ACTIONS[alert?.kind]?.let { label ->
        builder.addAction(0, label, link(context, alert!!.path, alert.id.hashCode() + 1))
      }
      try {
        // One notification per alert id, so one that comes twice shows once.
        manager.notify(alert?.id ?: "alert", 3, builder.build())
      } catch (_: SecurityException) {
        // The person turned notifications off since the check: nothing to show.
      }
    }

    /**
     * This app's resources, set to the language its words are in. Android picks a plural by the
     * phone's language even when the text is English: a Japanese phone would read "1 hours".
     */
    private fun wordResources(context: Context): Resources {
      val language = Configuration(context.resources.configuration)
      language.setLocale(Locale.forLanguageTag(context.getString(R.string.familyfi_language)))
      return context.createConfigurationContext(language).resources
    }

    /** FamilyFi Me (`com.getfamilyfi.me`, `.dev` for development builds) rather than FamilyFi. */
    fun isMe(context: Context): Boolean = context.packageName.removeSuffix(".dev") == "com.getfamilyfi.me"

    /** The app's own link for `path`, in its own scheme (`familyfi`, or `familyfi-me` in FamilyFi Me; `-dev` in development builds). */
    private fun link(context: Context, path: String, requestCode: Int): PendingIntent {
      val base = if (isMe(context)) "familyfi-me" else "familyfi"
      val scheme = if (context.packageName.endsWith(".dev")) "$base-dev" else base
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse("$scheme://${path.removePrefix("/")}"))
        .setPackage(context.packageName)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      return PendingIntent.getActivity(context, requestCode, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    /** Makes `id` the first time it is posted to; its sound can't change after, so each sound has its own. */
    private fun ensureChannel(context: Context, id: String) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val manager = context.getSystemService(NotificationManager::class.java)
      if (manager.getNotificationChannel(id) != null) return
      val me = isMe(context)
      // familyfi's ALERT_SOUND_COPY.androidChannels, which tests/unit/alert-sounds.test.ts checks.
      val (name, description) = when (id) {
        "asks" -> "Asks for more time" to "When your child asks for more time, with a short sound."
        "asks-quiet" -> "Asks for more time, no sound" to "While “Play a sound for asks” is off in FamilyFi."
        "answers-yes" -> "When a parent says yes" to "With a happy sound."
        "answers-no" -> "When a parent says not this time" to "With a soft sound."
        "answers-quiet" -> "When a parent answers, no sound" to "While “Play a sound for answers” is off in FamilyFi Me."
        else -> "Alerts" to (if (me) "When a parent answers your ask for more time." else "New devices waiting in Unassigned, and when FamilyFi can't reach your gateway.")
      }
      manager.createNotificationChannel(NotificationChannel(id, name, NotificationManager.IMPORTANCE_HIGH).apply {
        this.description = description
        val sound = when (id) {
          "asks" -> "familyfi_ask"
          "answers-yes" -> "familyfi_me_yes"
          "answers-no" -> "familyfi_me_no"
          else -> null
        }
        when {
          sound != null -> setSound(
            Uri.parse("android.resource://${context.packageName}/raw/$sound"),
            AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build(),
          )
          id.endsWith("-quiet") -> setSound(null, null)
        }
      })
    }
  }
}
