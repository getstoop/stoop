package org.getstoop.richtext

import android.graphics.RectF

// Where a custom emoji goes, as on iOS (EmojiBox.swift): a square centred
// on its line, the image inside it whole and in its own shape.
internal object EmojiBox {
  // The square's top edge from the baseline, down being positive.
  fun top(side: Float, ascent: Float, descent: Float): Float = (ascent + descent - side) / 2

  fun fit(width: Int, height: Int, side: Float): RectF {
    val scale = side / maxOf(width, height)
    val left = (side - width * scale) / 2
    val top = (side - height * scale) / 2
    return RectF(left, top, side - left, side - top)
  }
}
