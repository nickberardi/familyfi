package expo.modules.familyfialerts

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Shows each alert from the household's server. The push relay passes on only the ciphertext (`c`);
 * this opens it with the key kept on this device (AlertKeyStore) and posts the notification, whose
 * tap opens the app's own link. It holds no session and calls nothing. A Wear OS watch shows what
 * the phone posts. Both apps link it: FamilyFi (`com.getfamilyfi`) and FamilyFi Me
 * (`com.getfamilyfi.me`), each with its own name, scheme and channel words.
 */
class AlertMessagingService : FirebaseMessagingService() {
  override fun onMessageReceived(message: RemoteMessage) {
    val ciphertext = message.data["c"] ?: return
    val key = AlertKeyStore.read(this) ?: return
    val alert = AlertOpener.open(ciphertext, key, isMe(this))
    post(this, alert)
  }

  /** Google changed this app's token: the app sends its token to its server each time it opens. */
  override fun onNewToken(token: String) {}

  companion object {
    const val CHANNEL = "alerts"

    fun post(context: Context, alert: AlertOpener.Opened?) {
      val manager = NotificationManagerCompat.from(context)
      if (!manager.areNotificationsEnabled()) return
      ensureChannel(context)
      val me = isMe(context)
      val title = alert?.title ?: if (me) "FamilyFi Me" else "FamilyFi"
      val body = alert?.body ?: if (me) AlertOpener.ME_FALLBACK else AlertOpener.FALLBACK
      val builder = NotificationCompat.Builder(context, CHANNEL)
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

    private fun ensureChannel(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val manager = context.getSystemService(NotificationManager::class.java)
      if (manager.getNotificationChannel(CHANNEL) != null) return
      manager.createNotificationChannel(NotificationChannel(CHANNEL, "Alerts", NotificationManager.IMPORTANCE_HIGH).apply {
        description = if (isMe(context)) "When a parent answers your ask for more time." else "New devices waiting in Unassigned, and when FamilyFi can't reach your gateway."
      })
    }
  }
}
