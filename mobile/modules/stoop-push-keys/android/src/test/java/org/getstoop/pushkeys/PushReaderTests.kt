package org.getstoop.pushkeys

import android.util.Base64
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PushReaderTests {
  // The mention fixture, addressed to the server the phone calls "k3x9pq".
  private fun mention() = Repo.fixture("payload-mention.json")

  @Test
  fun findsTheKeyThatOpensItAmongSeveral() {
    val ours = TestSubscription()
    val keys = listOf(
      TestSubscription().candidate("dev-check"),
      PushReader.Candidate("broken", ByteArray(5)),
      ours.candidate("k3x9pq"),
      TestSubscription().candidate("zzz"),
    )
    val payload = checkNotNull(PushReader.read(ours.body(mention()), keys))
    assertEquals("k3x9pq", payload.serverId)
    assertEquals("0193a5b2-7c1e-7000-8000-0000000000e1", payload.messageId)
  }

  @Test
  fun noKeyOpensAPushFromAServerSinceRemoved() {
    val removed = TestSubscription()
    val keys = listOf(TestSubscription().candidate("k3x9pq"), TestSubscription().candidate("dev-check"))
    assertNull(PushReader.read(removed.body(mention()), keys))
    assertNull(PushReader.read(removed.body(mention()), emptyList()))
  }

  @Test
  fun refusesAPayloadNamingAnotherServerThanItsKey() {
    val ours = TestSubscription()
    assertNull(PushReader.read(ours.body(mention()), listOf(ours.candidate("other"))))
  }

  @Test
  fun refusesWhatIsNotAPayloadInside() {
    val ours = TestSubscription()
    val keys = listOf(ours.candidate("k3x9pq"))
    assertNull(PushReader.read(ours.body("hello"), keys))
    val laterVersion = mention().replace("\"v\":1", "\"v\":2")
    assertNull(PushReader.read(ours.body(laterVersion), keys))
  }

  @Test
  fun refusesABodyThatIsNotBase64OrNotAMessage() {
    val ours = TestSubscription()
    val keys = listOf(ours.candidate("k3x9pq"))
    assertNull(PushReader.read("not base64!", keys))
    assertNull(PushReader.read(Base64.encodeToString("too short".toByteArray(), Base64.NO_WRAP), keys))
  }

  // Only the relay's own form: the standard alphabet, padded, on one
  // line. Each of these the platform's decoder would read as the body.
  @Test
  fun refusesBase64InAnyOtherForm() {
    val ours = TestSubscription()
    val keys = listOf(ours.candidate("k3x9pq"))
    val body = ours.body(mention())
    assertTrue(body.endsWith("="))
    assertEquals("k3x9pq", PushReader.read(body, keys)?.serverId)
    assertNull(PushReader.read(body.trimEnd('='), keys))
    assertNull(PushReader.read(body.chunked(76).joinToString("\n"), keys))
    for (spliced in listOf("!!!!", "-_-_", "....", "éééé", "====", "    ")) {
      assertNull(spliced, PushReader.read(body.take(8) + spliced + body.drop(8), keys))
      assertNull(spliced, PushReader.read(spliced + body, keys))
    }
    // The URL alphabet is not the relay's.
    assertNull(PushReader.read(body.replace('+', '-').replace('/', '_'), keys))
  }
}
