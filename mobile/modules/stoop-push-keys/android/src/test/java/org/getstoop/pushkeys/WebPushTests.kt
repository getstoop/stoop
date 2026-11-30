package org.getstoop.pushkeys

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

// The same cases as the iOS extension's WebPushTests.swift. Run with
// `./gradlew :stoop-push-keys:testDebugUnitTest` in mobile/android.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class WebPushTests {
  // RFC 8291 section 5 and appendix A: the receiver's private key, auth
  // secret and public key, and the whole message.
  private val rfcPrivateKey = base64url("q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94")
  private val rfcPublicKey =
    base64url("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4")
  private val rfcKeys =
    checkNotNull(WebPush.Keys.stored(rfcPrivateKey + base64url("BTBZMqHH6r4Tts7J_aSIgg") + rfcPublicKey))
  private val rfcMessage = base64url(
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_" +
      "yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN")

  @Test
  fun opensTheRFCsExample() {
    val plain = WebPush.open(rfcMessage, rfcKeys)
    assertEquals("When I grow up, I want to be a watermelon", plain.toString(Charsets.UTF_8))
  }

  @Test
  fun takesOffTheServersPadding() {
    val subscription = TestSubscription()
    val keys = checkNotNull(WebPush.Keys.stored(subscription.stored))
    val message = subscription.seal("{\"v\":1}".toByteArray())
    // Header, key, one 256-byte record and its tag.
    assertEquals(21 + 65 + 256 + 16, message.size)
    assertEquals("{\"v\":1}", WebPush.open(message, keys).toString(Charsets.UTF_8))
  }

  @Test
  fun anotherKeyIsNotOurs() {
    val other = checkNotNull(WebPush.Keys.stored(TestSubscription().stored))
    assertThrows(WebPush.NotOurs::class.java) { WebPush.open(rfcMessage, other) }
  }

  @Test
  fun theRightKeyWithAnotherAuthSecretIsNotOurs() {
    val wrongAuth = checkNotNull(WebPush.Keys.stored(rfcPrivateKey + ByteArray(16) + rfcPublicKey))
    assertThrows(WebPush.NotOurs::class.java) { WebPush.open(rfcMessage, wrongAuth) }
  }

  @Test
  fun aChangedMessageIsNotOurs() {
    val changed = rfcMessage.copyOf()
    changed[changed.size - 20] = (changed[changed.size - 20].toInt() xor 1).toByte()
    assertThrows(WebPush.NotOurs::class.java) { WebPush.open(changed, rfcKeys) }
  }

  @Test
  fun whatIsNotAMessageIsMalformed() {
    val badKeyLength = rfcMessage.copyOf().also { it[20] = 64 }
    val badPoint = rfcMessage.copyOf().also { it[21] = 0x05 }
    // A point with the right mark that is not on the curve.
    val offCurve = rfcMessage.copyOf().also { it[85] = (it[85].toInt() xor 1).toByte() }
    val smallRecordSize = rfcMessage.copyOf().also { byteArrayOf(0, 0, 0, 18).copyInto(it, 16) }
    val messages = listOf(
      ByteArray(0), rfcMessage.copyOf(60), rfcMessage.copyOf(21 + 65 + 16), badKeyLength, badPoint, offCurve,
      smallRecordSize)
    for (message in messages) {
      assertThrows(WebPush.Malformed::class.java) { WebPush.open(message, rfcKeys) }
    }
  }

  // The stored public key is not checked against the scalar: a pair
  // that does not match opens nothing.
  @Test
  fun aPublicKeyThatIsNotTheScalarsIsNotOurs() {
    val stored = TestSubscription().stored
    rfcPrivateKey.copyInto(stored)
    val mismatched = checkNotNull(WebPush.Keys.stored(stored))
    assertThrows(WebPush.NotOurs::class.java) { WebPush.open(rfcMessage, mismatched) }
  }

  @Test
  fun storedKeysAreAHundredAndThirteenBytes() {
    val stored = TestSubscription().stored
    assertEquals(113, stored.size)
    assertNotNull(WebPush.Keys.stored(stored))
    assertNull(WebPush.Keys.stored(stored.copyOf(112)))
    assertNull(WebPush.Keys.stored(stored + 0))
    // An all-zero scalar is no private key, nor is one past the curve's order.
    assertNull(WebPush.Keys.stored(ByteArray(32) + stored.copyOfRange(32, 113)))
    assertNull(WebPush.Keys.stored(ByteArray(32) { 0xff.toByte() } + stored.copyOfRange(32, 113)))
    // A public key that is not a point on the curve.
    assertNull(WebPush.Keys.stored(stored.copyOf().also { it[112] = (it[112].toInt() xor 1).toByte() }))
    assertNull(WebPush.Keys.stored(stored.copyOf().also { it[48] = 0x05 }))
  }
}
