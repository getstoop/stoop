package org.getstoop.pushkeys

import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class PushStoreTests {
  @get:Rule val folder = TemporaryFolder()

  private val directory: File by lazy { File(folder.root, "push-store") }
  private val store: PushStore by lazy { PushStore(directory) }

  private fun refusal(run: () -> Unit): String {
    try {
      run()
    } catch (refused: PushKeysException) {
      return refused.code
    }
    fail("nothing was refused")
    return ""
  }

  @Test
  fun keepsOneFilePerKeyHoldingTheText() {
    val mirror = """{"showText":true,"servers":{"aaa111":{"name":"Café Street","spaces":3}}}"""
    store.set(PushMirror.STORE_KEY, mirror)
    store.set("dev-check", """{"launches":2}""")
    assertEquals(listOf("dev-check.json", "push-mirror.json"), directory.list()?.sorted())
    assertEquals(mirror, File(directory, "push-mirror.json").readText(Charsets.UTF_8))
    assertEquals(mirror, store.get(PushMirror.STORE_KEY))
  }

  @Test
  fun aKeyNeverWrittenReadsAsNull() {
    assertNull(store.get("push-mirror"))
    assertFalse(directory.exists())
  }

  @Test
  fun aWriteReplacesTheValueWholeAndLeavesNothingElse() {
    store.set("push-mirror", "x".repeat(5000))
    store.set("push-mirror", "{}")
    assertEquals("{}", store.get("push-mirror"))
    assertEquals(listOf("push-mirror.json"), directory.list()?.toList())
  }

  @Test
  fun aWriteCutShortChangesNothing() {
    store.set("push-mirror", """{"servers":{}}""")
    // What a write leaves when the app dies before the rename.
    File(directory, ".writing-123.tmp").writeText("""{"serv""")
    assertEquals("""{"servers":{}}""", store.get("push-mirror"))
  }

  @Test
  fun aReaderSeesTheOldValueOrTheNewNeverAPart() {
    val values = listOf("a".repeat(200_000), "b".repeat(100_000))
    store.set("push-mirror", values[0])
    val done = AtomicBoolean(false)
    val seen = mutableSetOf<String?>()
    val reader = thread {
      while (!done.get()) seen.add(store.get("push-mirror"))
    }
    repeat(200) { round -> store.set("push-mirror", values[round % 2]) }
    done.set(true)
    reader.join()
    assertTrue(seen.isNotEmpty())
    assertTrue(values.containsAll(seen))
  }

  @Test
  fun removeForgetsOneKey() {
    store.set("push-mirror", "{}")
    store.set("dev-check", "1")
    store.remove("dev-check")
    store.remove("dev-check")
    store.remove("never-set")
    assertNull(store.get("dev-check"))
    assertEquals("{}", store.get("push-mirror"))
  }

  @Test
  fun takesOnlyAValidKey() {
    for (key in listOf("", "../push-keys/aaa111", "a/b", "a.json", "-a")) {
      assertEquals(PushKeysException.INVALID_NAME, refusal { store.get(key) })
      assertEquals(PushKeysException.INVALID_NAME, refusal { store.set(key, "{}") })
      assertEquals(PushKeysException.INVALID_NAME, refusal { store.remove(key) })
    }
    assertFalse(directory.exists())
  }

  @Test
  fun aFaultOfTheFileSystemIsFailed() {
    assertTrue(File(directory, "push-mirror.json").mkdirs())
    assertEquals(PushKeysException.FAILED, refusal { store.get("push-mirror") })
    assertEquals(PushKeysException.FAILED, refusal { store.set("push-mirror", "{}") })
    val blocked = PushStore(folder.newFile("not-a-directory"))
    assertEquals(PushKeysException.FAILED, refusal { blocked.set("push-mirror", "{}") })
  }
}
