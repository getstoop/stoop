package org.getstoop.pushkeys

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

// What encrypts the key files (PushKeyFiles). An interface so the tests,
// which have no Android Keystore, can put a cipher of their own here.
internal interface PushKeyWrap {
  // The bytes encrypted, under a key made now if there is none.
  fun seal(plain: ByteArray): ByteArray

  // The bytes back, or null when nothing can open them any more: the
  // key they were sealed under is gone, or the tag fails. Any other
  // fault is thrown.
  fun open(sealed: ByteArray): ByteArray?
}

// One AES-256-GCM key in the Android Keystore, alias "stoop-push-keys",
// for every key file: the key never leaves the Keystore, and it asks for
// no user authentication, so the messaging service can open a file while
// the phone is locked. It goes with the app when the app is uninstalled.
//
// A sealed value is the nonce the Keystore chose (12 bytes), then the
// ciphertext and its 16-byte tag.
internal object PushKeystore : PushKeyWrap {
  private const val PROVIDER = "AndroidKeyStore"
  private const val ALIAS = "stoop-push-keys"
  private const val TRANSFORMATION = "AES/GCM/NoPadding"
  private const val NONCE_LENGTH = 12
  private const val TAG_LENGTH = 16

  override fun seal(plain: ByteArray): ByteArray {
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, key() ?: newKey())
    val nonce = cipher.iv
    check(nonce.size == NONCE_LENGTH) { "the Keystore chose a ${nonce.size}-byte nonce" }
    return nonce + cipher.doFinal(plain)
  }

  override fun open(sealed: ByteArray): ByteArray? {
    if (sealed.size < NONCE_LENGTH + TAG_LENGTH) return null
    val key = key() ?: return null
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_LENGTH * 8, sealed, 0, NONCE_LENGTH))
    return try {
      cipher.doFinal(sealed, NONCE_LENGTH, sealed.size - NONCE_LENGTH)
    } catch (_: AEADBadTagException) {
      null
    }
  }

  // Null only when the Keystore has no such key.
  private fun key(): SecretKey? =
    KeyStore.getInstance(PROVIDER).apply { load(null) }.getKey(ALIAS, null) as? SecretKey

  private fun newKey(): SecretKey {
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER)
    generator.init(
      KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build(),
    )
    return generator.generateKey()
  }
}
