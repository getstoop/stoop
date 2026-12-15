package org.getstoop.richtext

import android.graphics.drawable.Drawable
import android.view.View

// The custom emoji a view can draw, decoded, by the key JS gave each
// (api/emojiImages loads them and says when to forget them). Used on the
// main thread only.
internal object EmojiImages {
  private val images = HashMap<String, Drawable>()
  // The views on screen: one that shows a key draws it when it comes.
  private val showing = HashMap<View, (String) -> Boolean>()

  operator fun get(key: String): Drawable? = images[key]

  fun keep(key: String, image: Drawable) {
    images[key] = image
    for ((view, shows) in showing) if (shows(key)) view.invalidate()
  }

  fun forget() = images.clear()

  // From a view as it attaches, and as it detaches.
  fun watch(view: View, shows: (String) -> Boolean) {
    showing[view] = shows
    // One may have come while it was detached.
    view.invalidate()
  }

  fun unwatch(view: View) {
    showing.remove(view)
  }
}
