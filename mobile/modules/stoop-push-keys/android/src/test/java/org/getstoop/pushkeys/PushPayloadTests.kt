package org.getstoop.pushkeys

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PushPayloadTests {
  private val fixtures = listOf(
    "payload-mention.json", "payload-dm.json", "payload-thread-reply.json", "payload-cut.json", "payload-report.json",
    "payload-user-report.json", "payload-also-sent-reply.json")

  private fun changed(change: Map<String, Any>) = PushPayload.parse(Repo.changed("payload-mention.json", change))

  @Test
  fun readsEveryFixtureTheServerWrites() {
    for (name in fixtures) {
      assertNotNull(name, PushPayload.parse(Repo.fixture(name)))
    }
    val mention = checkNotNull(PushPayload.parse(Repo.fixture("payload-mention.json")))
    assertEquals("k3x9pq", mention.serverId)
    assertEquals(1, mention.kind)
    assertEquals("Bea Marsh", mention.actorName)
    assertEquals("@ada can you look at the build? It says \"<no tests>\" & stops", mention.preview)
    assertEquals(3, mention.waiting)
  }

  @Test
  fun carriesWhereATapGoesWithTheKindANumber() {
    val reply = checkNotNull(PushPayload.parse(Repo.fixture("payload-thread-reply.json")))
    assertEquals(
      mapOf(
        "serverId" to "k3x9pq",
        "itemId" to "0193a5b2-7c1e-7000-8000-000000000003",
        "kind" to 4,
        "spaceId" to "0193a5b2-7c1e-7000-8000-0000000000a1",
        "channelId" to "0193a5b2-7c1e-7000-8000-0000000000c1",
        "threadRootId" to "0193a5b2-7c1e-7000-8000-0000000000e0",
        "messageId" to "0193a5b2-7c1e-7000-8000-0000000000e3",
        "inChannel" to false,
      ),
      reply.data)
    // As JSON the kind is a number, which the app's notificationData asks for.
    val json = JSONObject(reply.data).toString()
    assertTrue(json, json.contains("\"kind\":4"))
  }

  @Test
  fun readsAReportWithNoChannelOrMessage() {
    val report = checkNotNull(PushPayload.parse(Repo.fixture("payload-report.json")))
    assertEquals(5, report.kind)
    assertEquals("The Stoop", report.spaceName)
    assertEquals(
      mapOf(
        "serverId" to "k3x9pq",
        "itemId" to "0193a5b2-7c1e-7000-8000-000000000005",
        "kind" to 5,
        "spaceId" to "0193a5b2-7c1e-7000-8000-0000000000a1",
        "channelId" to "",
        "threadRootId" to "",
        "messageId" to "",
        "inChannel" to false,
      ),
      report.data)
    // Its own item: a later report of the same message keeps the id.
    assertEquals("0193a5b2-7c1e-7000-8000-000000000005", report.entryKey)
    // A tap opens its space's Reports, so it can't do without the space.
    assertNull(PushPayload.parse(Repo.changed("payload-report.json", mapOf("spaceId" to ""))))
  }

  @Test
  fun readsAPersonReportThatNamesNothing() {
    val report = checkNotNull(PushPayload.parse(Repo.fixture("payload-user-report.json")))
    assertEquals(6, report.kind)
    assertEquals(
      mapOf(
        "serverId" to "k3x9pq",
        "itemId" to "0193a5b2-7c1e-7000-8000-000000000006",
        "kind" to 6,
        "spaceId" to "",
        "channelId" to "",
        "threadRootId" to "",
        "messageId" to "",
        "inChannel" to false,
      ),
      report.data)
    // Its own item.
    assertEquals("0193a5b2-7c1e-7000-8000-000000000006", report.entryKey)
  }

  @Test
  fun refusesAVersionItDoesNotKnow() {
    assertNull(changed(mapOf("v" to 2)))
    assertNull(changed(mapOf("v" to "1")))
    assertNull(changed(mapOf("v" to JSONObject.NULL)))
  }

  @Test
  fun ignoresFieldsItDoesNotKnow() {
    assertNotNull(changed(mapOf("later" to JSONObject(mapOf("a" to 1)))))
  }

  @Test
  fun refusesAPayloadThatIsNotWhole() {
    val every = listOf(
      "serverId", "itemId", "kind", "spaceId", "channelId", "threadRootId", "messageId", "inChannel", "actorName",
      "preview",
      "spaceName", "channelName", "waiting")
    for (field in every) {
      assertNull(field, changed(mapOf(field to JSONObject.NULL)))
      // Present, and null.
      val nulled = JSONObject(Repo.fixture("payload-mention.json")).put(field, JSONObject.NULL).toString()
      assertTrue(nulled, nulled.contains("\"$field\":null"))
      assertNull(field, PushPayload.parse(nulled))
    }
    for (field in listOf("serverId", "itemId", "channelId", "messageId")) {
      assertNull(field, changed(mapOf(field to "")))
    }
    assertNull(changed(mapOf("kind" to "mention")))
    assertNull(changed(mapOf("kind" to true)))
    assertNull(changed(mapOf("waiting" to 1.5)))
    assertNull(PushPayload.parse("[1]"))
    assertNull(PushPayload.parse("not json"))
  }
}
