package org.getstoop.pushkeys

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

// The cases the app's notificationContent and the iOS extension run too
// (mobile/extensions/notification-service/cases/content.json), so a push
// says what the app's own notification would.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ContentCasesTests {
  @Test
  fun saysWhatTheAppSays() {
    val cases = JSONObject(Repo.contentCases()).getJSONArray("cases")
    assertTrue(cases.length() > 0)

    for (index in 0 until cases.length()) {
      val entry = cases.getJSONObject(index)
      val name = entry.getString("name")
      val fields = JSONObject(Repo.fixture(entry.getString("fixture")))
      val change = entry.optJSONObject("change")
      for (key in change?.keys() ?: emptyList<String>().iterator()) {
        fields.put(key, change?.get(key))
      }
      val payload = checkNotNull(PushPayload.parse(fields.toString())) { name }

      val given = entry.getJSONObject("settings")
      val settings = PushSettings(
        showText = given.getBoolean("showText"),
        serverName = given.getString("serverName"),
        manyServers = given.getBoolean("manyServers"),
        manySpaces = given.getBoolean("manySpaces"))

      val expected = entry.getJSONObject("expect")
      val words = PushWords.of(payload, settings)
      assertEquals(name, expected.getString("title"), words.title)
      assertEquals(name, expected.getString("subtitle"), words.subtitle)
      assertEquals(name, expected.getString("body"), words.body)
    }
  }
}
