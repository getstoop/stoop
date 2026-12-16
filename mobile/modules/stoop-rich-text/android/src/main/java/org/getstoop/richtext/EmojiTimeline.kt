package org.getstoop.richtext

// Which of an animated emoji's frames shows when, in milliseconds, as on
// iOS (EmojiTimeline.swift). It goes by the clock's time, not by when it
// began: every copy is in step, GIFs of the same pace change together, and
// one that was off screen comes back where it would have been.
internal class EmojiTimeline(delays: List<Int>) {
  // When each frame ends, from the first one's start. As browsers do: a
  // delay this short asks for the default.
  private val ends = delays.runningFold(0) { total, delay -> total + if (delay <= 10) 100 else delay }.drop(1).toIntArray()

  val count get() = ends.size

  fun delay(index: Int): Int = if (index == 0) ends[0] else ends[index] - ends[index - 1]

  // A frame, and when the next one's turn comes.
  class Turn(val index: Int, val until: Long)

  fun at(now: Long): Turn {
    val into = (now % ends.last()).toInt()
    // The first to end after it: where `into + 1` is, or would go.
    val found = ends.binarySearch(into + 1)
    val index = if (found >= 0) found else -found - 1
    return Turn(index, now - into + ends[index])
  }
}
