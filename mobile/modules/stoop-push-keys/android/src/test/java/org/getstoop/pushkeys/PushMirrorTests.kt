package org.getstoop.pushkeys

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PushMirrorTests {
  @Test
  fun readsWhatTheAppWrote() {
    val read = PushMirror(
      """{"showText":true,"servers":{"a":{"name":"Elm Street","spaces":3},"b":{"name":"Oak","spaces":1}}}""")
    assertEquals(
      PushSettings(showText = true, serverName = "Elm Street", manyServers = true, manySpaces = true),
      read.settings("a"))
    assertEquals(
      PushSettings(showText = true, serverName = "Oak", manyServers = true, manySpaces = false),
      read.settings("b"))
  }

  @Test
  fun hidesTheTextWhenTheSwitchIsOff() {
    assertFalse(PushMirror("""{"showText":false,"servers":{}}""").settings("a").showText)
  }

  // After the app's data is cleared the store is empty.
  @Test
  fun withNothingMirroredHidesTheTextAndNamesTheSpaceButNoServer() {
    val careful = PushSettings(showText = false, serverName = "", manyServers = false, manySpaces = true)
    assertEquals(careful, PushMirror(null).settings("a"))
    assertEquals(careful, PushMirror("{half").settings("a"))
    assertEquals(careful, PushMirror("[]").settings("a"))
    assertEquals(careful, PushMirror("""{"showText":1,"servers":7}""").settings("a"))
  }

  @Test
  fun aServerNotMirroredHasNoNameAndItsSpaceIsNamed() {
    val read = PushMirror("""{"showText":true,"servers":{"a":{"name":"Elm Street","spaces":1}}}""")
    assertEquals(
      PushSettings(showText = true, serverName = "", manyServers = false, manySpaces = true),
      read.settings("dev-check"))
  }

  @Test
  fun aSpaceCountNotKnownYetNamesTheSpace() {
    val read = PushMirror("""{"showText":true,"servers":{"a":{"name":"Elm Street"}}}""")
    assertTrue(read.settings("a").manySpaces)
  }

  @Test
  fun onlyTheOneSavedServerOwnsTheBadge() {
    assertTrue(PushMirror("""{"servers":{"a":{"name":"Elm"}}}""").isOnlyServer("a"))
    assertFalse(PushMirror("""{"servers":{"a":{"name":"Elm"}}}""").isOnlyServer("b"))
    assertFalse(PushMirror("""{"servers":{"a":{"name":"Elm"},"b":{"name":"Oak"}}}""").isOnlyServer("a"))
    assertFalse(PushMirror(null).isOnlyServer("a"))
  }
}
