package org.getstoop.richtext

import android.content.ComponentCallbacks2
import android.content.res.Configuration
import android.content.res.Resources
import android.graphics.drawable.Drawable
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.sharedobjects.SharedRef
import kotlin.math.roundToInt

internal class NotAnAnimation : CodedException("The image is no animation")

class StoopRichTextModule : Module() {
  private val memory = object : ComponentCallbacks2 {
    override fun onTrimMemory(level: Int) {
      // The app merely leaving the screen is not a shortage.
      if (level != ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) MovingEmoji.shared.easeMemory()
    }
    override fun onConfigurationChanged(config: Configuration) {}

    @Deprecated("The system calls onTrimMemory too")
    override fun onLowMemory() {}
  }

  override fun definition() = ModuleDefinition {
    Name("StoopRichText")

    OnCreate { appContext.reactContext?.applicationContext?.registerComponentCallbacks(memory) }
    OnDestroy { appContext.reactContext?.applicationContext?.unregisterComponentCallbacks(memory) }

    // Synchronous, on the JS thread: the paragraph's height at a width, so
    // a row renders at its height the first time. Both in dp; the layout
    // is built in pixels, as the view draws it.
    Function("measure") { doc: RichDoc, width: Double ->
      val density = (appContext.reactContext?.resources ?: Resources.getSystem()).displayMetrics.density
      RichLayout(doc, (width * density).roundToInt(), density).heightDp
    }

    // The custom emoji the views draw (EmojiImages).
    AsyncFunction("keepEmojiImage") { key: String, image: SharedRef<Drawable> ->
      EmojiImages.keep(key, image.ref)
    }.runOnQueue(Queues.MAIN)
    // And the GIFs of the animated ones (MovingEmoji). Anything that is no
    // animation is refused, for JS to ask again.
    AsyncFunction("keepMovingEmoji") { key: String, image: SharedRef<Drawable>, promise: Promise ->
      val drawable = image.ref
      MovingEmoji.shared.keep(key, { EmojiGif.read(drawable) }) { kept ->
        if (kept) promise.resolve() else promise.reject(NotAnAnimation())
      }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("hasMovingEmoji") { key: String ->
      MovingEmoji.shared.has(key)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction<Unit>("forgetEmojiImages") {
      MovingEmoji.shared.forget()
      EmojiImages.forget()
    }.runOnQueue(Queues.MAIN)

    // The first view is the module's default: the timeline's paragraph.
    View(RichTextView::class) {
      Events("onPressLink", "onReveal")
      OnViewDestroys { view: RichTextView -> view.destroyed() }
      Prop("doc") { view: RichTextView, doc: RichDoc ->
        view.doc = doc
      }
    }

    // The composer's field (RichField.tsx).
    View(RichEditorView::class) {
      Events(
        "onEditorChange", "onEditorSelection", "onEditorHeight", "onEditorFocus", "onEditorBlur",
        "onEditorPaste", "onEditorCopy", "onEditorKey",
      )
      Prop("editorStyle") { view: RichEditorView, style: EditorStyleRecord ->
        view.setStyle(style)
      }
      Prop("placeholder") { view: RichEditorView, text: String ->
        view.setPlaceholder(text)
      }
      Prop("label") { view: RichEditorView, text: String ->
        view.label = text
      }
      Prop("fieldId") { view: RichEditorView, id: String ->
        view.fieldId = id
      }
      Prop("autoFocus") { view: RichEditorView, on: Boolean ->
        view.autoFocus = on
      }
      Prop("document") { view: RichEditorView, document: EditorDocumentRecord ->
        view.setDocument(document)
      }
      Prop("emoji") { view: RichEditorView, emoji: Map<String, String>? ->
        view.setEmoji(emoji)
      }
      Prop("emojiFailed") { view: RichEditorView, failed: Boolean ->
        view.setEmojiFailed(failed)
      }
      Prop("reader") { view: RichEditorView, reader: EditorReaderRecord ->
        view.setReader(reader)
      }

      AsyncFunction("focus") { view: RichEditorView ->
        view.focus()
      }.runOnQueue(Queues.MAIN)
      AsyncFunction("blur") { view: RichEditorView ->
        view.blur()
      }.runOnQueue(Queues.MAIN)
      AsyncFunction("replaceBeforeCaret") { view: RichEditorView, count: Int, text: String ->
        view.replaceBeforeCaret(count, text)
      }.runOnQueue(Queues.MAIN)
      AsyncFunction("format") { view: RichEditorView, name: String ->
        view.format(name)
      }.runOnQueue(Queues.MAIN)
      AsyncFunction("insertMention") { view: RichEditorView, count: Int, mention: EditorMentionRecord, after: String ->
        view.insertMention(count, mention, after)
      }.runOnQueue(Queues.MAIN)
      AsyncFunction("replaceSelection") { view: RichEditorView, text: String, mention: EditorMentionRecord?, after: String ->
        view.replaceSelection(text, mention, after)
      }.runOnQueue(Queues.MAIN)
      AsyncFunction("holdSelection") { view: RichEditorView ->
        view.holdSelection()
      }.runOnQueue(Queues.MAIN)
      AsyncFunction("releaseSelection") { view: RichEditorView ->
        view.releaseSelection()
      }.runOnQueue(Queues.MAIN)
      AsyncFunction("markMention") { view: RichEditorView, location: Int, typed: String, mention: EditorMentionRecord ->
        view.markMention(location, typed, mention)
      }.runOnQueue(Queues.MAIN)
      AsyncFunction("linkDraft") { view: RichEditorView ->
        view.linkDraft()
      }.runOnQueue(Queues.MAIN)
      AsyncFunction("setLink") { view: RichEditorView, text: String, href: String ->
        view.setLink(text, href)
      }.runOnQueue(Queues.MAIN)
      AsyncFunction("removeLink") { view: RichEditorView ->
        view.removeLink()
      }.runOnQueue(Queues.MAIN)
      AsyncFunction("insertLines") { view: RichEditorView, lines: List<EditorLineRecord> ->
        view.insertLines(lines.map { it.line })
      }.runOnQueue(Queues.MAIN)
      AsyncFunction("commit") { view: RichEditorView ->
        view.commit()
      }.runOnQueue(Queues.MAIN)
    }
  }
}
