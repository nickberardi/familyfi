package expo.modules.familyfialerts

import android.content.Context
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * This device's side of alerts from the household's server: Google's push token, and the key each
 * alert is locked with (AlertKeyStore). Alerts need Firebase, which starts from the app's own
 * resources (the FamilyFi app's Firebase config plugin); a build without them offers none.
 */
class FamilyfiAlertsModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext)

  override fun definition() = ModuleDefinition {
    Name("FamilyfiAlerts")

    Constant("available") { FirebaseApp.getApps(context).isNotEmpty() }

    /** Firebase has one service for every build; the relay reads this only for Apple. */
    Constant("channel") { if (context.packageName.endsWith(".dev")) "development" else "release" }

    /** `granted` or `denied`; the app asks for the permission itself (PermissionsAndroid). */
    AsyncFunction("permission") {
      if (NotificationManagerCompat.from(context).areNotificationsEnabled()) "granted" else "denied"
    }

    /** Google's push token for this app, or null when notifications are off or Firebase is missing. */
    AsyncFunction("token") { promise: Promise ->
      if (!NotificationManagerCompat.from(context).areNotificationsEnabled() || FirebaseApp.getApps(context).isEmpty()) {
        promise.resolve(null)
        return@AsyncFunction
      }
      FirebaseMessaging.getInstance().token
        .addOnSuccessListener { token -> promise.resolve(token) }
        .addOnFailureListener { error -> promise.reject("E_ALERT_TOKEN", error.message ?: "No push token.", error) }
    }

    AsyncFunction("key") { AlertKeyStore.key(context) }

    AsyncFunction("hasKey") { AlertKeyStore.has(context) }

    AsyncFunction("forget") { AlertKeyStore.forget(context) }

    /** Whether an ask or an answer plays its sound here (familyfi `ALERT_SOUND_SETTING`, "alertSound"). */
    AsyncFunction("soundOn") { AlertMessagingService.soundOn(context) }

    AsyncFunction("setSoundOn") { on: Boolean -> AlertMessagingService.setSoundOn(context, on) }
  }
}
