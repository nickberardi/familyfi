package expo.modules.familyfialerts

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle

/**
 * Android's notification settings for the app link here ("Additional settings in the app",
 * CATEGORY_NOTIFICATION_PREFERENCES): it opens the app's own Alerts screen by its link, where the
 * sound switch is, and closes. FamilyFi's is `more/alerts`, FamilyFi Me's `about/alerts`, in each
 * app's scheme (`-dev` in development builds), as a tapped alert's link is.
 */
class AlertSettingsActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val me = AlertMessagingService.isMe(this)
    val base = if (me) "familyfi-me" else "familyfi"
    val scheme = if (packageName.endsWith(".dev")) "$base-dev" else base
    val path = if (me) "about/alerts" else "more/alerts"
    startActivity(
      Intent(Intent.ACTION_VIEW, Uri.parse("$scheme://$path"))
        .setPackage(packageName)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
    finish()
  }
}
