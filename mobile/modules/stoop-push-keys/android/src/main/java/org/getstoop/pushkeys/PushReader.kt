package org.getstoop.pushkeys

import android.util.Base64

// From what the relay hands the phone to the payload inside. A push names
// no subscription, so every key pair the phone holds is tried until one
// opens it: a wrong key fails the tag. The key's ID is the app's local
// ID for its server, which the payload must name too.
internal object PushReader {
  class Candidate(
    // The local server ID the keys are kept under.
    val id: String,
    // The stored 48 bytes (WebPush.Keys).
    val stored: ByteArray,
  )

  // Null when the body is not base64, no key opens it, what is inside is
  // not a payload this version reads, or it names another server than
  // the key that opened it.
  fun read(body: String, keys: List<Candidate>): PushPayload? {
    val message = decode(body) ?: return null
    for (candidate in keys) {
      val pair = WebPush.Keys.stored(candidate.stored) ?: continue
      try {
        val plain = WebPush.open(message, pair)
        return PushPayload.parse(plain.toString(Charsets.UTF_8))?.takeIf { it.serverId == candidate.id }
      } catch (_: WebPush.NotOurs) {
        continue
      } catch (_: WebPush.Malformed) {
        return null
      }
    }
    return null
  }

  // Standard base64 with its padding, as the relay writes it. The
  // platform's decoder would take it unpadded or broken over lines too.
  private fun decode(body: String): ByteArray? {
    if (body.length % 4 != 0 || body.any { it.isWhitespace() }) return null
    return try {
      Base64.decode(body, Base64.DEFAULT)
    } catch (_: IllegalArgumentException) {
      null
    }
  }
}
