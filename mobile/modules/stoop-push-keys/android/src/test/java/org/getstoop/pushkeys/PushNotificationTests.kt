package org.getstoop.pushkeys

import android.util.Base64
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

// From what the relay sends to the notification shown, or to nothing.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PushNotificationTests {
  private val subscription = TestSubscription()

  // Two servers saved, the text shown, the account in several spaces of
  // the first.
  private val mirror =
    """{"showText":true,"servers":{"k3x9pq":{"name":"Elm Street","spaces":2},"home_server-2":{"name":"Home","spaces":1}}}"""

  // A fixture as it arrives, sealed to the keys kept for its server.
  private fun pushed(fixture: String, mirror: String? = this.mirror): PushNotification? {
    val payload = Repo.fixture(fixture)
    val keys = listOf(
      TestSubscription().candidate("dev-check"),
      subscription.candidate(JSONObject(payload).getString("serverId")))
    return PushNotification.of(subscription.body(payload), keys, mirror)
  }

  @Test
  fun aMentionIsItsOwnNotification() {
    assertEquals(
      PushNotification(
        identifier = "k3x9pq:0193a5b2-7c1e-7000-8000-000000000001",
        title = "Bea Marsh mentioned you",
        subtitle = "#general · The Stoop · Elm Street",
        body = "@ada can you look at the build? It says \"<no tests>\" & stops",
        data = mapOf(
          "serverId" to "k3x9pq",
          "itemId" to "0193a5b2-7c1e-7000-8000-000000000001",
          "kind" to 1,
          "spaceId" to "0193a5b2-7c1e-7000-8000-0000000000a1",
          "channelId" to "0193a5b2-7c1e-7000-8000-0000000000c1",
          "threadRootId" to "",
          "messageId" to "0193a5b2-7c1e-7000-8000-0000000000e1",
          "inChannel" to true,
        ),
      ),
      pushed("payload-mention.json"))
  }

  @Test
  fun aReportNamesItsSpaceAndOpensItsReports() {
    assertEquals(
      PushNotification(
        identifier = "k3x9pq:0193a5b2-7c1e-7000-8000-000000000005",
        title = "Bea Marsh reported a message",
        // Among two servers, the server; the space is the body, and the
        // message is never said.
        subtitle = "Elm Street",
        body = "The Stoop",
        data = mapOf(
          "serverId" to "k3x9pq",
          "itemId" to "0193a5b2-7c1e-7000-8000-000000000005",
          "kind" to 5,
          "spaceId" to "0193a5b2-7c1e-7000-8000-0000000000a1",
          "channelId" to "",
          "threadRootId" to "",
          "messageId" to "",
          "inChannel" to false,
        ),
      ),
      pushed("payload-report.json"))
  }

  @Test
  fun aDirectMessageIsHeldUnderItsConversation() {
    val shown = checkNotNull(pushed("payload-dm.json"))
    assertEquals("home_server-2:0193a5b2-7c1e-7000-8000-0000000000d1", shown.identifier)
    assertEquals("Joaquín", shown.title)
    // No channel or space to name, only the server among several.
    assertEquals("Home", shown.subtitle)
    assertEquals("café at 4? ☕", shown.body)
    assertEquals(3, shown.data["kind"])
    assertEquals("", shown.data["spaceId"])
  }

  @Test
  fun aThreadReplyIsHeldUnderItsThread() {
    val shown = checkNotNull(pushed("payload-thread-reply.json"))
    assertEquals("k3x9pq:0193a5b2-7c1e-7000-8000-0000000000e0", shown.identifier)
    assertEquals("dee replied in a thread", shown.title)
    assertEquals("#releases · The Stoop · Elm Street", shown.subtitle)
    assertEquals("Agreed, ship it.", shown.body)
    assertEquals("0193a5b2-7c1e-7000-8000-0000000000e0", shown.data["threadRootId"])
  }

  @Test
  fun aReplyAlsoSentToADirectMessageIsHeldUnderItsConversation() {
    val shown = checkNotNull(pushed("payload-also-sent-reply.json"))
    assertEquals("home_server-2:0193a5b2-7c1e-7000-8000-0000000000d1", shown.identifier)
    assertEquals("0193a5b2-7c1e-7000-8000-0000000000e5", shown.data["threadRootId"])
    assertEquals(true, shown.data["inChannel"])
  }

  // Whoever it is for, in the thread or not; in a space it is its thread's.
  @Test
  fun anAlsoSentReplyIsKeyedByItsConversationAndByItsThreadInASpace() {
    for (kind in listOf(3, 4)) {
      val change = mapOf("kind" to kind, "channelId" to "channel", "threadRootId" to "root")
      val direct = checkNotNull(PushPayload.parse(Repo.changed("payload-also-sent-reply.json", change)))
      assertEquals("kind $kind", "channel", direct.entryKey)
      val inSpace = checkNotNull(
        PushPayload.parse(Repo.changed("payload-also-sent-reply.json", change + ("spaceId" to "space"))))
      assertEquals("kind $kind", "root", inSpace.entryKey)
    }
  }

  @Test
  fun aReplyIsItsOwnNotification() {
    val shown = checkNotNull(pushed("payload-cut.json"))
    assertEquals("k3x9pq:0193a5b2-7c1e-7000-8000-000000000004", shown.identifier)
    assertEquals("Someone replied to you", shown.title)
    assertEquals("The first part of a reply far too long to fit", shown.body)
  }

  // A kind this version does not know is keyed by its item, as core's
  // activityEntryKey keys it.
  @Test
  fun theEntryKeyFollowsTheKind() {
    val keys = mapOf(
      0 to "item", 1 to "item", 2 to "item", 3 to "root", 4 to "root", 5 to "item")
    for ((kind, expected) in keys) {
      val payload = checkNotNull(
        PushPayload.parse(
          Repo.changed(
            "payload-thread-reply.json",
            mapOf("kind" to kind, "itemId" to "item", "channelId" to "channel", "threadRootId" to "root"))))
      assertEquals("kind $kind", expected, payload.entryKey)
    }
  }

  @Test
  fun aDirectMessageOutsideAThreadIsKeyedByItsConversation() {
    val payload = checkNotNull(
      PushPayload.parse(Repo.changed("payload-dm.json", mapOf("channelId" to "channel", "threadRootId" to ""))))
    assertEquals("channel", payload.entryKey)
  }

  // After the app's data is cleared, or before its first write: the
  // text hidden, the server not named, the space named.
  @Test
  fun withNoMirrorItSaysNeitherWhoNorWhat() {
    for (missing in listOf(null, "", "{half")) {
      val shown = checkNotNull(pushed("payload-mention.json", mirror = missing))
      assertEquals("k3x9pq:0193a5b2-7c1e-7000-8000-000000000001", shown.identifier)
      assertEquals("Someone mentioned you", shown.title)
      assertEquals("#general · The Stoop", shown.subtitle)
      assertEquals("", shown.body)
      assertEquals("0193a5b2-7c1e-7000-8000-0000000000e1", shown.data["messageId"])
    }
    val direct = checkNotNull(pushed("payload-dm.json", mirror = null))
    assertEquals("New direct message", direct.title)
    assertNull(direct.subtitle)
  }

  @Test
  fun aMessageWithNoBodyShowsNothing() {
    assertNull(PushNotification.of(null, listOf(subscription.candidate("k3x9pq")), mirror))
    assertNull(PushNotification.of("", listOf(subscription.candidate("k3x9pq")), mirror))
  }

  @Test
  fun aBodyThatIsNotBase64ShowsNothing() {
    val keys = listOf(subscription.candidate("k3x9pq"))
    assertNull(PushNotification.of("not base64!", keys, mirror))
    val body = subscription.body(Repo.fixture("payload-mention.json"))
    assertNull(PushNotification.of(body.trimEnd('='), keys, mirror))
    assertNull(PushNotification.of(Base64.encodeToString("too short".toByteArray(), Base64.NO_WRAP), keys, mirror))
  }

  // A server since removed, whose keys went with it; or no keys at all.
  @Test
  fun aPushNoKeyOpensShowsNothing() {
    val body = subscription.body(Repo.fixture("payload-mention.json"))
    assertNull(PushNotification.of(body, listOf(TestSubscription().candidate("k3x9pq")), mirror))
    assertNull(PushNotification.of(body, listOf(PushReader.Candidate("k3x9pq", ByteArray(5))), mirror))
    assertNull(PushNotification.of(body, emptyList(), mirror))
  }

  @Test
  fun whatIsNotAVersionOnePayloadShowsNothing() {
    val keys = listOf(subscription.candidate("k3x9pq"))
    assertNull(PushNotification.of(subscription.body("hello"), keys, mirror))
    val later = Repo.changed("payload-mention.json", mapOf("v" to 2))
    assertNull(PushNotification.of(subscription.body(later), keys, mirror))
    val partial = Repo.changed("payload-mention.json", mapOf("messageId" to JSONObject.NULL))
    assertNull(PushNotification.of(subscription.body(partial), keys, mirror))
  }

  @Test
  fun aPayloadNamingAnotherServerThanItsKeyShowsNothing() {
    val body = subscription.body(Repo.fixture("payload-mention.json"))
    assertNull(PushNotification.of(body, listOf(subscription.candidate("dev-check")), mirror))
  }
}
