package org.getstoop.richtext

import android.graphics.Bitmap
import android.graphics.Color
import java.nio.ByteBuffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

// How animated emoji play: the frame for a time, the one clock, what is
// kept and when it goes, the same cases as iOS's MovingEmojiTests.

// Time that passes only when told, and work that waits to be run.
private class World : EmojiRuntime {
  class Timer(val at: Long, val work: () -> Unit)

  var now = 1_000_000L
  val timers = ArrayList<Timer>()
  val decodes = ArrayDeque<() -> Unit>()
  var wakes = 0

  override fun now() = now
  override fun after(delay: Long, work: () -> Unit) {
    timers.add(Timer(now + delay, work))
  }
  override fun decode(work: () -> Unit) = decodes.addLast(work)
  override fun main(work: () -> Unit) = work()

  fun decode() {
    while (decodes.isNotEmpty()) decodes.removeFirst()()
  }

  fun pass(time: Long) {
    val end = now + time
    while (true) {
      val timer = timers.filter { it.at <= end }.minByOrNull { it.at } ?: break
      timers.remove(timer)
      now = maxOf(now, timer.at)
      wakes++
      timer.work()
      decode()
    }
    now = end
  }
}

private class File(frames: Int = 4, delay: Int = 100) : EmojiFile {
  override val timeline = EmojiTimeline(List(frames) { delay })
  override val width = 128
  override val height = 128
  val decoded = ArrayList<Int>()

  override fun frame(index: Int, side: Int): Bitmap? {
    decoded.add(index)
    return Bitmap.createBitmap(index + 1, 1, Bitmap.Config.ARGB_8888)
  }
}

private class Paragraph : EmojiPlace {
  var arrived = 0
  var moves = 0
  override fun emojiArrived() {
    arrived++
  }
  override fun emojiMoved() {
    moves++
  }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MovingEmojiTests {
  private val world = World()
  private val emoji = MovingEmoji(world)

  private fun keep(key: String, file: EmojiFile) {
    emoji.keep(key, { file }) {}
    world.decode()
  }
  private fun shown(side: Int, vararg keys: String) = Paragraph().also {
    emoji.hold(it, keys.associateWith { side })
    emoji.see(it, true)
  }
  private fun index(key: String) = emoji.image(key)?.let { it.width - 1 }

  @Test
  fun frameGoesByTheTime() {
    val timeline = EmojiTimeline(listOf(50, 200, 100))
    assertEquals(listOf(0, 0, 1, 1, 2, 2, 0), listOf(0L, 49, 50, 249, 250, 349, 350).map { timeline.at(it).index })
    assertEquals(400, timeline.at(360).until)
    assertEquals(350, timeline.at(300).until)
  }

  @Test
  fun tooShortADelayIsTheDefault() {
    val timeline = EmojiTimeline(listOf(0, 10, 20))
    assertEquals(listOf(100, 100, 20), (0..2).map(timeline::delay))
  }

  @Test
  fun ticksKeepToOneGrid() {
    assertEquals(132, EmojiClock.tick(100, 0))
    assertEquals(132, EmojiClock.tick(0, 100))
    assertEquals(165, EmojiClock.tick(132, 132))
  }

  @Test
  fun playsOnceDecodedAndGoesRound() {
    val file = File()
    keep("party", file)
    val view = shown(50, "party")
    assertNull("the still shows until then", emoji.image("party"))
    world.decode()
    assertEquals(1, view.arrived)
    assertEquals(0, index("party"))
    world.pass(50)
    for (expected in listOf(1, 2, 3, 0, 1)) {
      world.pass(100)
      assertEquals(expected, index("party"))
    }
    assertEquals("each decoded once", listOf(0, 1, 2, 3), file.decoded)
  }

  @Test
  fun gifsOfOnePaceAreOneRedraw() {
    keep("party", File())
    keep("wave", File())
    val view = shown(50, "party", "wave")
    world.decode()
    view.moves = 0
    world.wakes = 0
    world.pass(1050)
    assertEquals(10, view.moves)
    assertEquals("and the clock sleeps in between", 10, world.wakes)
  }

  @Test
  fun aFastGifGoesAtTheClocksPace() {
    keep("party", File(frames = 10, delay = 20))
    val view = shown(50, "party")
    world.decode()
    view.moves = 0
    world.pass(990)
    assertEquals(30, view.moves)
  }

  @Test
  fun clockStopsWhenNoneIsSeen() {
    keep("party", File())
    val view = shown(50, "party")
    val other = shown(50, "party")
    world.decode()
    assertNotNull(emoji.ticking)
    emoji.see(view, false)
    assertNotNull(emoji.ticking)
    emoji.see(other, false)
    assertNull(emoji.ticking)
    view.moves = 0
    world.pass(500)
    assertEquals(0, view.moves)
    emoji.see(view, true)
    assertNotNull(emoji.ticking)
    assertEquals("drawn as it is seen", 1, view.moves)
    // A cover closing over it takes it out of the paragraph.
    emoji.hold(view, emptyMap())
    assertNull(emoji.ticking)
  }

  @Test
  fun aLongGifIsDecodedAFewAhead() {
    val file = File(frames = 500)
    keep("party", file)
    val view = shown(60, "party")
    world.decode()
    assertEquals(1, view.arrived)
    assertEquals(0, emoji.bytes)
    val before = index("party")!!
    world.pass(1000)
    assertEquals(before + 10, index("party"))
    assertEquals((0..before + 10 + EmojiLimits.AHEAD).toList(), file.decoded)
    // Back after a while, it carries on rather than racing to catch up.
    emoji.see(view, false)
    world.pass(5000)
    emoji.see(view, true)
    world.pass(100)
    assertTrue(index("party")!! <= before + 13)
  }

  @Test
  fun longestUnseenMakesRoom() {
    // 1.9 MB each: six fit.
    val six = 6 * 100 * 100 * 4 * 48
    for (key in listOf("a", "b", "c", "d", "e", "f")) {
      keep(key, File(frames = 48))
      val view = shown(100, key)
      world.decode()
      emoji.see(view, false)
      world.pass(10)
    }
    assertEquals(six, emoji.bytes)
    keep("g", File(frames = 48))
    shown(100, "g")
    world.decode()
    assertEquals(six, emoji.bytes)
    assertNotNull("its last image stays in its place", emoji.image("a"))
    for (key in listOf("b", "c", "d", "e", "f")) shown(100, key)
    val again = File(frames = 48)
    keep("h", again)
    val last = shown(100, "h")
    world.decode()
    assertEquals("those in sight are not dropped", six, emoji.bytes)
    assertEquals("so it plays a few frames ahead", 1, last.arrived)
    assertEquals(EmojiLimits.AHEAD + 1, again.decoded.size)
  }

  @Test
  fun framesGoWhenUnseenAndTheFileWhenUnheld() {
    keep("party", File())
    val view = shown(50, "party")
    world.decode()
    emoji.see(view, false)
    world.pass(2 * EmojiLimits.IDLE)
    assertEquals(0, emoji.bytes)
    assertTrue(emoji.has("party"))
    emoji.see(view, true)
    world.decode()
    assertTrue(emoji.bytes > 0)
    emoji.release(view)
    world.pass(2 * EmojiLimits.IDLE)
    assertFalse(emoji.has("party"))
    assertEquals(0, world.timers.size)
  }

  @Test
  fun memoryWarningKeepsNone() {
    keep("party", File())
    val view = shown(50, "party")
    world.decode()
    emoji.easeMemory()
    assertEquals(0, emoji.bytes)
    assertNotNull(emoji.image("party"))
    world.decode()
    val moves = view.moves
    world.pass(1050)
    assertTrue("it plays on", view.moves >= moves + 10)
    assertEquals(0, emoji.bytes)
  }

  @Test
  fun largerPlaceIsDecodedAgain() {
    val file = File()
    keep("party", file)
    shown(50, "party")
    world.decode()
    shown(80, "party")
    assertNotNull(emoji.image("party"))
    world.decode()
    assertEquals(80 * 80 * 4 * 4, emoji.bytes)
    shown(50, "party")
    world.decode()
    assertEquals(8, file.decoded.size)
  }

  @Test
  fun smallAgainOnceTheLargePlaceIsGone() {
    // Too many to keep at the large size, few enough at the small one.
    keep("party", File(frames = 100))
    val large = shown(90, "party")
    world.decode()
    assertEquals(0, emoji.bytes)
    emoji.release(large)
    val small = shown(60, "party")
    emoji.see(small, false)
    world.pass(2 * EmojiLimits.IDLE)
    emoji.see(small, true)
    world.decode()
    assertEquals(60 * 60 * 4 * 100, emoji.bytes)
  }

  @Test
  fun forgetStopsAndDropsWhatLandsAfter() {
    keep("party", File())
    val view = shown(50, "party")
    emoji.forget()
    world.decode()
    assertNull(emoji.image("party"))
    assertNull(emoji.ticking)
    assertEquals(0, view.arrived)
    assertFalse(emoji.has("party"))
    val kept = ArrayList<Boolean>()
    emoji.keep("party", { File() }) { kept.add(it) }
    emoji.forget()
    world.decode()
    assertFalse("nor one being read", emoji.has("party"))
    emoji.keep("party", { null }) { kept.add(it) }
    world.decode()
    assertEquals(listOf(false, false), kept)
  }

  // Two frames of 4 by 2, red then blue, a quarter of a second each.
  private val file =
    "4749463839610400020000000021ff0b4e45545343415045322e30030100000021f9040019000000" +
      "2c000000000400020080ff00000000ff0203846f050021f90400190000002c000000000400020080" +
      "ff00000000ff02038c6f05003b"

  @Test
  fun readsAGif() {
    val gif = EmojiGif.read(ByteBuffer.wrap(file.chunked(2).map { it.toInt(16).toByte() }.toByteArray()))!!
    assertEquals(2, gif.timeline.count)
    assertEquals(250, gif.timeline.delay(0))
    assertEquals("never larger than it is", 4 * 2 * 4 * 2, gif.bytes(60))
    val colours = listOf(0, 1, 0).map { gif.frame(it, 60)!!.getPixel(0, 0) }
    assertEquals(listOf(Color.RED, Color.BLUE, Color.RED), colours)
    assertEquals(listOf(2, 1), gif.frame(1, 2)!!.let { listOf(it.width, it.height) })
    assertNull(EmojiGif.read(ByteBuffer.wrap("<html>".toByteArray())))
  }
}
