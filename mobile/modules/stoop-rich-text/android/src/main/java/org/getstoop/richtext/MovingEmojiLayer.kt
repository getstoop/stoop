package org.getstoop.richtext

import android.graphics.Canvas
import android.graphics.Paint
import android.view.View

// A paragraph's animated emoji, each drawn over its place in the words
// (EmojiSpan), which the words, drawn first, have said.
internal class MovingEmojiLayer(private val words: RichTextView) : View(words.context) {
  private val paint = Paint(Paint.FILTER_BITMAP_FLAG)

  init {
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
  }

  override fun onDraw(canvas: Canvas) {
    val text = words.currentLayout()?.text ?: return
    for (span in text.getSpans(0, text.length, EmojiSpan::class.java)) {
      val image = span.moving?.let(MovingEmoji.shared::image) ?: continue
      val box = EmojiBox.fit(image.width, image.height, span.side)
      box.offset(span.left, span.top)
      canvas.drawBitmap(image, null, box, paint)
    }
  }
}
