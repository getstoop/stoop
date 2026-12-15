package org.getstoop.richtext

import android.graphics.drawable.Drawable
import android.view.View

// The custom emoji a view can draw, decoded, by the key JS gave each
// (api/emojiImages loads them and says when to forget them). Used on the
// main thread only.
internal object EmojiImages {
  private val images = HashMap<String, Drawable>()
  // The views on screen, each with how it draws again: one that shows a
  // key draws it when it comes.
  private val showing = HashMap<View, Pair<(String) -> Boolean, () -> Unit>>()

  operator fun get(key: String): Drawable? = images[key]

  fun keep(key: String, image: Drawable) {
    images[key] = image
    for ((shows, redraw) in showing.values) if (shows(key)) redraw()
  }

  fun forget() = images.clear()

  // From a view as it attaches, and as it detaches. A view whose text is
  // drawn from a cache of its own (an EditText) says how to redraw it.
  fun watch(view: View, redraw: () -> Unit = view::invalidate, shows: (String) -> Boolean) {
    showing[view] = shows to redraw
    // One may have come while it was detached.
    redraw()
  }

  fun unwatch(view: View) {
    showing.remove(view)
  }
}
