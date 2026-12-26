package org.getstoop.richtext

import android.graphics.RectF
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

// Where a custom emoji goes in its line and its image in it, the same
// cases as tests/ios EmojiBoxTests.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class EmojiBoxTests {
  @Test
  fun imageIsFittedWholeInItsOwnShape() {
    assertEquals(RectF(0f, 0f, 20f, 20f), EmojiBox.fit(64, 64, 20f))
    assertEquals(RectF(0f, 7.5f, 20f, 12.5f), EmojiBox.fit(128, 32, 20f))
    assertEquals(RectF(7.5f, 0f, 12.5f, 20f), EmojiBox.fit(32, 128, 20f))
  }

  @Test
  fun squareIsCentredOnItsLine() {
    val top = EmojiBox.top(20f, ascent = -14f, descent = 4f)
    assertEquals(-15f, top)
    assertEquals("as far over the font's line as under it", -14f - top, top + 20f - 4f)
  }
}

// A record as JS would hand it over: its fields have no setters.
internal fun <T : Any> T.with(vararg fields: Pair<String, Any?>): T = apply {
  for ((name, value) in fields) javaClass.getDeclaredField(name).apply { isAccessible = true }.set(this, value)
}

private const val SIDE = 21.0
private fun words(text: String) = RichRun().with("text" to text)
private fun emoji(link: String? = null) = RichRun().with(
  "text" to ":party_time:",
  "emoji" to RichEmoji().with("side" to SIDE, "image" to "party"),
  "link" to link,
  "linkId" to link?.let { 7 },
)
private fun laidOut(width: Int, vararg runs: RichRun) = RichLayout(RichDoc().with("runs" to runs.toList()), width, 1f)

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class EmojiLayoutTests {
  @Test
  fun takesItsSquareAndNoMoreHeight() {
    val layout = laidOut(300, emoji())
    assertEquals(SIDE.toFloat(), layout.layout.getLineWidth(0))
    assertEquals(laidOut(300, words("a")).heightDp, layout.heightDp, 0.0)
  }

  @Test
  fun severalInARowWrapBetweenThem() {
    val layout = laidOut(50, emoji(), emoji(), emoji())
    assertEquals(listOf(0, 2), (0 until layout.layout.lineCount).map { layout.layout.getLineStart(it) })
  }

  @Test
  fun isSaidByItsNameInALink() {
    val layout = laidOut(300, words("see "), emoji("https://x.org"))
    assertEquals(listOf(":party_time:"), layout.links.map { it.label.toString() })
  }
}
