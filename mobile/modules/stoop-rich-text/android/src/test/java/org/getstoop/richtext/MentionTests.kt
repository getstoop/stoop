package org.getstoop.richtext

import android.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private fun words(text: String) = RichRun().with("text" to text)

// A pill as native.ts builds it: its words, then its glyph as a run of its
// own. Boxed, both runs share a fill.
private fun mention(handle: String, glyph: String = "person", boxed: Boolean = false): Array<RichRun> {
  val box = if (boxed) arrayOf("fill" to Color.valueOf(0), "fillId" to 0) else emptyArray()
  return arrayOf(
    RichRun().with("text" to handle, *box),
    RichRun().with("text" to "\uFFFC", "glyph" to glyph, *box),
  )
}

private fun laidOut(width: Int, vararg runs: RichRun) = RichLayout(RichDoc().with("runs" to runs.toList()), width, 1f)

// Lays the runs out at every width from one that holds the longest pill to
// one that holds everything, and checks each glyph is on the line its
// handle ends on.
private fun assertGlyphsStay(widestPill: Array<RichRun>, vararg runs: RichRun) {
  val narrowest = laidOut(10_000, *widestPill).layout.getLineWidth(0).toInt() + 1
  val widest = laidOut(10_000, *runs).layout.getLineWidth(0).toInt() + 1
  var wrapped = 0
  for (width in narrowest..widest) {
    val laid = laidOut(width, *runs)
    if (laid.layout.lineCount > 1) wrapped++
    for (glyph in laid.text.getSpans(0, laid.text.length, GlyphSpan::class.java)) {
      val at = laid.text.getSpanStart(glyph)
      val handleEnd = (at - 1 downTo 0).first { laid.text[it].isLetterOrDigit() }
      assertEquals("at width $width", laid.layout.getLineForOffset(handleEnd), laid.layout.getLineForOffset(at))
    }
  }
  assertTrue("some widths wrap", wrapped > 0)
}

// A mention's glyph stays on the line its handle ends on.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MentionLayoutTests {
  @Test
  fun glyphStaysWithItsHandle() {
    val casey = mention("@casey")
    assertGlyphsStay(casey, words("ask "), *casey, words(" about it"))
  }

  @Test
  fun groupGlyphStaysInItsBox() {
    val movers = mention("@movers", "group", boxed = true)
    assertGlyphsStay(movers, words("ask "), *movers, words(" about it"))
  }

  @Test
  fun glyphsStayInARowOfMentions() {
    val robin = mention("@robin_b")
    assertGlyphsStay(robin, *mention("@casey"), words(" "), *robin, words(" "), *mention("@ada"))
  }
}
