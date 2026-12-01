package org.getstoop.pushkeys

import android.util.Base64
import java.io.File
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.SecureRandom
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject

// Files the tests read where the repo keeps them (build.gradle names
// the repo's root).
internal object Repo {
  private val root = File(checkNotNull(System.getProperty("stoop.repo")) { "stoop.repo is not set" })

  // One of the server's payload fixtures (internal/push/testdata).
  fun fixture(name: String): String = File(root, "internal/push/testdata/$name").readText()

  // The wording cases the app and the iOS extension run too.
  fun contentCases(): String =
    File(root, "mobile/extensions/notification-service/cases/content.json").readText()

  // A fixture with fields replaced, or removed by JSONObject.NULL.
  fun changed(name: String, change: Map<String, Any>): String {
    val fields = JSONObject(fixture(name))
    for ((key, value) in change) {
      if (value == JSONObject.NULL) fields.remove(key) else fields.put(key, value)
    }
    return fields.toString()
  }
}

internal fun base64url(text: String): ByteArray = Base64.decode(text, Base64.URL_SAFE)

// A point as 65 bytes: 0x04, then x and y, each 32 bytes big-endian.
internal fun uncompressed(point: ECPoint): ByteArray = byteArrayOf(4) + fixed(point.affineX) + fixed(point.affineY)

// 32 bytes, big-endian, zeros in front.
internal fun fixed(number: BigInteger): ByteArray {
  val bytes = number.toByteArray()
  return if (bytes.size >= 32) bytes.copyOfRange(bytes.size - 32, bytes.size) else ByteArray(32 - bytes.size) + bytes
}

// A subscription as the phone holds it, and the sender's side of RFC
// 8291 for it, padded as the server pads (internal/webpush): the
// delimiter, then zeros to a multiple of 256.
internal class TestSubscription {
  private val pair = newKeyPair()
  private val publicKey = (pair.public as ECPublicKey).w
  val auth = ByteArray(16).also { SecureRandom().nextBytes(it) }

  val stored: ByteArray
    get() = fixed((pair.private as ECPrivateKey).s) + auth + uncompressed(publicKey)

  fun candidate(id: String) = PushReader.Candidate(id, stored)

  fun seal(plain: ByteArray): ByteArray {
    val sender = newKeyPair()
    val senderPublic = uncompressed((sender.public as ECPublicKey).w)
    val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
    val agreement = KeyAgreement.getInstance("ECDH")
    agreement.init(sender.private)
    agreement.doPhase(KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(publicKey, P256.spec)), true)
    val inputKey = WebPush.hkdf(
      auth, agreement.generateSecret(),
      "WebPush: info\u0000".toByteArray() + uncompressed(publicKey) + senderPublic, 32)
    val contentKey = WebPush.hkdf(salt, inputKey, "Content-Encoding: aes128gcm\u0000".toByteArray(), 16)
    val nonce = WebPush.hkdf(salt, inputKey, "Content-Encoding: nonce\u0000".toByteArray(), 12)
    var record = plain + 0x02.toByte()
    record += ByteArray((256 - record.size % 256) % 256)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(contentKey, "AES"), GCMParameterSpec(128, nonce))
    return salt + byteArrayOf(0, 0, 0x10, 0, 65) + senderPublic + cipher.doFinal(record)
  }

  // What the relay puts in "c": the body in standard base64.
  fun body(plain: String): String = Base64.encodeToString(seal(plain.toByteArray()), Base64.NO_WRAP)

  private fun newKeyPair() =
    KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
}
