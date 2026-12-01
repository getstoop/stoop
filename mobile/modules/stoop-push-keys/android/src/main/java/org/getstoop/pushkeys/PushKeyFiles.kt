package org.getstoop.pushkeys

import java.io.File
import java.security.KeyPairGenerator
import java.security.SecureRandom
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec

// A Web Push subscription's keys (RFC 8291), one file per ID:
//
//   <directory>/<ID>.key
//
// holding the 113 bytes WebPush.Keys reads (the private key's scalar,
// the auth secret, the public key's point), sealed by the wrap
// (PushKeyWrap: on a phone, a key in the Android Keystore). The pair is
// an ordinary software key, since a push is opened with the scalar
// itself. One file holds it all, so a pair is there whole or not at all.
//
// The directory is under the app's no-backup files (PushFiles), so the
// keys are never in a backup, and they do not outlive the app: unlike
// the iOS keychain, an uninstall takes them, and a new install makes new
// ones.
//
// What a read answers:
//   - No file: the ID has no keys.
//   - A file nothing can open any more (the wrap's key is gone, or the
//     tag fails), or one that opens to something that is no key pair:
//     the ID has no keys, and ensure replaces the file.
//   - Any other fault of the wrap or the file system:
//     ERR_PUSH_KEYS_FAILED, never "no keys". A passing fault must not
//     have the app make keys again.
internal class PushKeyFiles(private val directory: File, private val wrap: PushKeyWrap) {
  // The ID's keys, made now if it has none.
  fun ensure(id: String): ByteArray = synchronized(lock) {
    read(id)?.let { return it }
    val stored = newKeys()
    val file = file(id)
    try {
      WholeFile.write(file, wrap.seal(stored))
    } catch (fault: Exception) {
      throw PushKeysException.failed("storing keys", fault)
    }
    stored
  }

  // The ID's keys, or null when it has none (the rules above).
  fun read(id: String): ByteArray? {
    val file = file(id)
    val stored = try {
      WholeFile.read(file)?.let { wrap.open(it) }
    } catch (fault: Exception) {
      throw PushKeysException.failed("reading keys", fault)
    }
    return stored?.takeIf { WebPush.Keys.stored(it) != null }
  }

  // Nothing to delete is not an error.
  fun delete(id: String) = synchronized(lock) {
    val file = file(id)
    try {
      WholeFile.delete(file)
    } catch (fault: Exception) {
      throw PushKeysException.failed("deleting keys", fault)
    }
  }

  // Every ID that has keys, with them, for the messaging service to try
  // on a push. An ID whose keys cannot be read now is left out.
  fun all(): List<PushReader.Candidate> {
    val ids = directory.list().orEmpty()
      .filter { it.endsWith(SUFFIX) }
      .map { it.removeSuffix(SUFFIX) }
      .filter(PushNames::isValid)
      .sorted()
    return ids.mapNotNull { id ->
      try {
        read(id)?.let { PushReader.Candidate(id, it) }
      } catch (_: PushKeysException) {
        null
      }
    }
  }

  private fun file(id: String): File {
    PushNames.check(id)
    return File(directory, id + SUFFIX)
  }

  // The scalar (32), the auth secret (16), the uncompressed point (65).
  private fun newKeys(): ByteArray {
    try {
      val pair = KeyPairGenerator.getInstance("EC")
        .apply { initialize(ECGenParameterSpec("secp256r1")) }
        .generateKeyPair()
      val auth = ByteArray(AUTH_LENGTH).also { SecureRandom().nextBytes(it) }
      val point = (pair.public as ECPublicKey).w
      val stored = fixed((pair.private as ECPrivateKey).s.toByteArray()) + auth +
        byteArrayOf(UNCOMPRESSED) + fixed(point.affineX.toByteArray()) + fixed(point.affineY.toByteArray())
      checkNotNull(WebPush.Keys.stored(stored)) { "the new pair is not one a push opens with" }
      return stored
    } catch (fault: Exception) {
      throw PushKeysException.failed("making keys", fault)
    }
  }

  // A number's bytes as 32, big-endian: the sign byte off, zeros in front.
  private fun fixed(number: ByteArray): ByteArray =
    if (number.size >= COORDINATE_LENGTH) {
      number.copyOfRange(number.size - COORDINATE_LENGTH, number.size)
    } else {
      ByteArray(COORDINATE_LENGTH - number.size) + number
    }

  companion object {
    private const val SUFFIX = ".key"
    private const val COORDINATE_LENGTH = 32
    private const val AUTH_LENGTH = 16
    private const val UNCOMPRESSED: Byte = 4

    // Making keys is a read, then a write; one at a time across every
    // instance, so two calls for one ID get the same pair.
    private val lock = Any()
  }
}
