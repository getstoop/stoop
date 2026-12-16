package org.getstoop.richtext

import android.graphics.Rect
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewTreeObserver

// Which of the paragraphs with animated emoji are in sight. Looked at as
// their window draws, ten times a second at most: scrolling, a new layout
// and a screen sliding in all draw, and nothing comes into sight without.
// One whose screen is behind another isn't attached.
internal object EmojiSight {
  private val rows = LinkedHashSet<RichTextView>()
  private val handler = Handler(Looper.getMainLooper())
  private var looking = false
  private val visible = Rect()
  private val drawing = ViewTreeObserver.OnPreDrawListener {
    lookSoon()
    true
  }

  // From a row in a window, and as it leaves it.
  fun watch(row: RichTextView) {
    if (!rows.add(row)) return
    row.viewTreeObserver.addOnPreDrawListener(drawing)
    lookSoon()
  }

  fun unwatch(row: RichTextView) {
    if (!rows.remove(row)) return
    row.viewTreeObserver.removeOnPreDrawListener(drawing)
    MovingEmoji.shared.see(row, false)
  }

  private fun lookSoon() {
    if (looking) return
    looking = true
    handler.postDelayed({
      looking = false
      look()
    }, 100)
  }

  private fun look() {
    for (row in rows) {
      val seen = row.windowVisibility == View.VISIBLE && row.isShown && row.getGlobalVisibleRect(visible)
      MovingEmoji.shared.see(row, seen)
    }
  }
}
