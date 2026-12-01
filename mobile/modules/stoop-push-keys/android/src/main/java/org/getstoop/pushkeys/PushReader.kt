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
    // The stored bytes (WebPush.Keys).
    val stored: ByteArray,
  )

  // Null when the body is not base64, no key opens it, what is inside is
  // not a payload this version reads, or it names another server than
  // the key that opened it.
  fun read(body: String, keys: List<Candidate>): PushPayload? {
    val message = decode(body) ?: return null
    for (candidate in keys) {
      try {
        val pair = WebPush.Keys.stored(candidate.stored) ?: continue
        val plain = WebPush.open(message, pair)
        return PushPayload.parse(plain.toString(Charsets.UTF_8))?.takeIf { it.serverId == candidate.id }
      } catch (_: WebPush.NotOurs) {
        continue
      } catch (_: Exception) {
        // Anyone can send a push: whatever a provider or the parser
        // throws at one, it is no notification, never a crash.
        return null
      }
    }
    return null
  }

  private val standardBase64 = Regex("[A-Za-z0-9+/]*={0,2}")

  // Standard base64 with its padding, as the relay writes it. The
  // platform's decoder skips any character outside the alphabet and
  // takes a body unpadded, so the form is checked first.
  private fun decode(body: String): ByteArray? {
    if (body.length % 4 != 0 || !standardBase64.matches(body)) return null
    return try {
      Base64.decode(body, Base64.DEFAULT)
    } catch (_: IllegalArgumentException) {
      null
    }
  }
}
