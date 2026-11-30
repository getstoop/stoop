package org.getstoop.pushkeys

import java.math.BigInteger
import java.security.GeneralSecurityException
import java.security.KeyFactory
import java.security.PrivateKey
import java.security.spec.ECFieldFp
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPrivateKeySpec
import java.security.spec.ECPublicKeySpec
import java.security.spec.EllipticCurve
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

// Opening a Web Push message (RFC 8291) in the aes128gcm content coding
// (RFC 8188), one record:
//
//   salt (16) | record size (4) | key ID length (1) | key ID | record
//
// The key ID is the sender's ephemeral P-256 public key, 65 bytes
// uncompressed. The record is the ciphertext and its 16-byte tag; the
// plaintext ends with the last-record delimiter 0x02 and any padding
// zeros. The same rules as WebPush.swift in the iOS extension.
internal object WebPush {
  sealed class Failure : Exception()

  // Not a message any key could open.
  class Malformed : Failure()

  // These keys did not open it; others might.
  class NotOurs : Failure()

  // A subscription's keys as the app keeps them, the same bytes as on
  // iOS: 48, the private key's raw scalar (32) then the auth secret (16).
  class Keys private constructor(
    val privateKey: PrivateKey,
    // The public key as a 65-byte uncompressed point.
    val publicKey: ByteArray,
    val auth: ByteArray,
  ) {
    companion object {
      const val STORED_LENGTH = 48

      // Null for another length, or a scalar that is no private key.
      fun stored(stored: ByteArray): Keys? {
        if (stored.size != STORED_LENGTH) return null
        val scalar = BigInteger(1, stored.copyOfRange(0, SCALAR_LENGTH))
        if (scalar.signum() == 0 || scalar >= P256.spec.order) return null
        val privateKey = try {
          KeyFactory.getInstance("EC").generatePrivate(ECPrivateKeySpec(scalar, P256.spec))
        } catch (_: GeneralSecurityException) {
          return null
        }
        val publicKey = P256.uncompressed(P256.multiply(P256.spec.generator, scalar))
        return Keys(privateKey, publicKey, stored.copyOfRange(SCALAR_LENGTH, STORED_LENGTH))
      }
    }
  }

  private const val SCALAR_LENGTH = 32
  private const val SALT_LENGTH = 16
  private const val HEADER_LENGTH = 21
  private const val PUBLIC_KEY_LENGTH = 65
  private const val TAG_LENGTH = 16
  private const val LAST_RECORD: Byte = 0x02

  // The message's plaintext, its delimiter and padding taken off.
  @Throws(Failure::class)
  fun open(message: ByteArray, keys: Keys): ByteArray {
    // At least the header, the key and a record of one delimiter.
    if (message.size <= HEADER_LENGTH + PUBLIC_KEY_LENGTH + TAG_LENGTH ||
      message[HEADER_LENGTH - 1].toInt() != PUBLIC_KEY_LENGTH
    ) {
      throw Malformed()
    }
    val salt = message.copyOfRange(0, SALT_LENGTH)
    val recordSize = message.copyOfRange(SALT_LENGTH, HEADER_LENGTH - 1)
      .fold(0L) { size, byte -> (size shl 8) or (byte.toLong() and 0xff) }
    val senderBytes = message.copyOfRange(HEADER_LENGTH, HEADER_LENGTH + PUBLIC_KEY_LENGTH)
    val record = message.copyOfRange(HEADER_LENGTH + PUBLIC_KEY_LENGTH, message.size)
    // One record only: a longer body would be several.
    val sender = P256.point(senderBytes)
    if (record.size > recordSize || sender == null) throw Malformed()

    val shared = try {
      val agreement = KeyAgreement.getInstance("ECDH")
      agreement.init(keys.privateKey)
      agreement.doPhase(KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(sender, P256.spec)), true)
      agreement.generateSecret()
    } catch (_: GeneralSecurityException) {
      throw NotOurs()
    }
    val keyInfo = "WebPush: info\u0000".toByteArray() + keys.publicKey + senderBytes
    val inputKey = hkdf(salt = keys.auth, inputKey = shared, info = keyInfo, length = 32)
    val contentKey = hkdf(salt, inputKey, "Content-Encoding: aes128gcm\u0000".toByteArray(), 16)
    val nonce = hkdf(salt, inputKey, "Content-Encoding: nonce\u0000".toByteArray(), 12)

    // A wrong key fails here, on the tag.
    val padded = try {
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(contentKey, "AES"), GCMParameterSpec(TAG_LENGTH * 8, nonce))
      cipher.doFinal(record)
    } catch (_: GeneralSecurityException) {
      throw NotOurs()
    }

    val end = padded.indexOfLast { it != 0.toByte() }
    if (end < 0 || padded[end] != LAST_RECORD) throw Malformed()
    return padded.copyOfRange(0, end)
  }

  // HKDF with SHA-256 (RFC 5869) for up to 32 bytes: one block of the
  // expansion is all a key or a nonce needs.
  internal fun hkdf(salt: ByteArray, inputKey: ByteArray, info: ByteArray, length: Int): ByteArray {
    require(length <= 32)
    val pseudoRandomKey = hmac(salt, inputKey)
    return hmac(pseudoRandomKey, info + 1.toByte()).copyOf(length)
  }

  private fun hmac(key: ByteArray, data: ByteArray): ByteArray {
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(key, "HmacSHA256"))
    return mac.doFinal(data)
  }
}

// The curve P-256 (secp256r1, FIPS 186-4 D.1.2.3), written out: the
// platform names it only from API 26, and has no call that gives a
// private scalar's public point, which RFC 8291's key derivation takes.
internal object P256 {
  private val prime = BigInteger("ffffffff00000001000000000000000000000000ffffffffffffffffffffffff", 16)
  private val a = prime - BigInteger.valueOf(3)
  private val b = BigInteger("5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b", 16)

  val spec = ECParameterSpec(
    EllipticCurve(ECFieldFp(prime), a, b),
    ECPoint(
      BigInteger("6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296", 16),
      BigInteger("4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5", 16),
    ),
    BigInteger("ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551", 16),
    1,
  )

  // An uncompressed point (0x04, x, y) on the curve, else null.
  fun point(bytes: ByteArray): ECPoint? {
    if (bytes.size != 65 || bytes[0] != 4.toByte()) return null
    val x = BigInteger(1, bytes.copyOfRange(1, 33))
    val y = BigInteger(1, bytes.copyOfRange(33, 65))
    if (x >= prime || y >= prime) return null
    val right = (x.pow(3) + a * x + b).mod(prime)
    return if (y.pow(2).mod(prime) == right) ECPoint(x, y) else null
  }

  fun uncompressed(point: ECPoint): ByteArray =
    byteArrayOf(4) + fixed(point.affineX) + fixed(point.affineY)

  // scalar × point, by double and add. Not constant time: it is used
  // once per stored key, on the phone, for the public half alone.
  fun multiply(point: ECPoint, scalar: BigInteger): ECPoint {
    var result = ECPoint.POINT_INFINITY
    for (bit in scalar.bitLength() - 1 downTo 0) {
      result = add(result, result)
      if (scalar.testBit(bit)) result = add(result, point)
    }
    return result
  }

  private fun add(first: ECPoint, second: ECPoint): ECPoint {
    if (first == ECPoint.POINT_INFINITY) return second
    if (second == ECPoint.POINT_INFINITY) return first
    val slope = if (first.affineX == second.affineX) {
      if ((first.affineY + second.affineY).mod(prime).signum() == 0) return ECPoint.POINT_INFINITY
      (BigInteger.valueOf(3) * first.affineX.pow(2) + a) * (BigInteger.valueOf(2) * first.affineY).modInverse(prime)
    } else {
      (second.affineY - first.affineY) * (second.affineX - first.affineX).mod(prime).modInverse(prime)
    }
    val x = (slope.pow(2) - first.affineX - second.affineX).mod(prime)
    val y = (slope * (first.affineX - x) - first.affineY).mod(prime)
    return ECPoint(x, y)
  }

  // 32 bytes, big-endian, zeros in front.
  fun fixed(number: BigInteger): ByteArray {
    val bytes = number.toByteArray()
    return if (bytes.size >= 32) bytes.copyOfRange(bytes.size - 32, bytes.size) else ByteArray(32 - bytes.size) + bytes
  }
}
