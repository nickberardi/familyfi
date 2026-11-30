package expo.modules.familyfialerts

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The key each alert is locked with: 32 random bytes made on this device and sent only to the
 * household's own server. It is kept in the app's preferences wrapped by a key in the Android
 * Keystore, which never leaves it.
 */
object AlertKeyStore {
  private const val PREFS = "familyfi.alerts"
  private const val ITEM = "key"
  private const val WRAP = "familyfi-alerts"

  /** The key in base64, made the first time. */
  fun key(context: Context): String {
    read(context)?.let { return Base64.encodeToString(it, Base64.NO_WRAP) }
    val key = ByteArray(32).also { SecureRandom().nextBytes(it) }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, wrapKey()) }
    val sealed = cipher.iv + cipher.doFinal(key)
    prefs(context).edit().putString(ITEM, Base64.encodeToString(sealed, Base64.NO_WRAP)).apply()
    return Base64.encodeToString(key, Base64.NO_WRAP)
  }

  fun has(context: Context): Boolean = prefs(context).contains(ITEM)

  /** The key's bytes, or null when there is none or it can no longer be read. */
  fun read(context: Context): ByteArray? = runCatching {
    val sealed = Base64.decode(prefs(context).getString(ITEM, null) ?: return null, Base64.NO_WRAP)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
      init(Cipher.DECRYPT_MODE, wrapKey(), GCMParameterSpec(128, sealed, 0, 12))
    }
    cipher.doFinal(sealed, 12, sealed.size - 12)
  }.getOrNull()

  fun forget(context: Context) {
    prefs(context).edit().remove(ITEM).apply()
  }

  private fun wrapKey(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getKey(WRAP, null) as? SecretKey)?.let { return it }
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    generator.init(
      KeyGenParameterSpec.Builder(WRAP, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build(),
    )
    return generator.generateKey()
  }

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}
