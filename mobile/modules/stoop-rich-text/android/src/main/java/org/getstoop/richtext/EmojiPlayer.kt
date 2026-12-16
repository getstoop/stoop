package org.getstoop.richtext

import android.graphics.Bitmap
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

// An animated emoji's file: its frames, decoded one at a time off the main
// thread.
internal interface EmojiFile {
  val timeline: EmojiTimeline
  val width: Int
  val height: Int

  // A frame inside a square of `side` pixels, never larger than it is.
  fun frame(index: Int, side: Int): Bitmap?

  fun pixels(side: Int): Pair<Int, Int> {
    val scale = min(1f, side.toFloat() / max(width, height))
    return max(1, (width * scale).roundToInt()) to max(1, (height * scale).roundToInt())
  }

  // What all its frames take at a size.
  fun bytes(side: Int): Int = pixels(side).let { (wide, high) -> wide * high * 4 * timeline.count }
}

// One animated emoji, however many places show it (MovingEmoji).
internal class EmojiPlayer(val file: EmojiFile) {
  class Ready(val index: Int, val image: Bitmap)

  sealed class Frames {
    object None : Frames()

    // All of them, on their way.
    class Loading : Frames()

    class Kept(val all: List<Bitmap>) : Frames()

    // Too many to keep: the next few, `next` the one to decode after them
    // and `asked` how many are on their way.
    class Ahead(val ready: ArrayDeque<Ready> = ArrayDeque(), var next: Int = 0, var asked: Int = 0) : Frames()
  }

  var frames: Frames = Frames.None

  // The kept frames' bytes, counted from when they are asked for.
  var bytes = 0

  // The pixels a side the frames are decoded for, 0 with none.
  var side = 0

  // What shows now; it stays when the frames are dropped.
  var image: Bitmap? = null
    private set
  var playing = false
  var lastSeen = 0L

  // When the image next changes.
  var due = 0L
    private set

  // A decode under way finds `frames` changed, and is dropped.
  fun drop() {
    frames = Frames.None
    bytes = 0
    side = 0
  }

  // The image for a time; true when it changed.
  fun advance(now: Long): Boolean {
    when (val held = frames) {
      is Frames.None, is Frames.Loading -> return false
      is Frames.Kept -> {
        val turn = file.timeline.at(now)
        due = turn.until
        if (image === held.all[turn.index]) return false
        image = held.all[turn.index]
        return true
      }
      is Frames.Ahead -> {
        // Late or just back, it carries on from where it was.
        if (now < due) return false
        val turn = held.ready.removeFirstOrNull() ?: return false
        image = turn.image
        due = max(due, now - EmojiClock.PERIOD) + file.timeline.delay(turn.index)
        return true
      }
    }
  }
}
