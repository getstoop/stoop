import ExpoModulesCore
import UIKit

final class NotAnAnimation: Exception {
  override var reason: String { "The image is no animation" }
}

public class StoopRichTextModule: Module {
  public func definition() -> ModuleDefinition {
    Name("StoopRichText")

    // Synchronous, on the JS thread: the paragraph's height at a width, so
    // a row renders at its height the first time.
    Function("measure") { (doc: RichDoc, width: Double) -> Double in
      Double(RichLayout(doc: doc, width: CGFloat(width)).height)
    }

    // The custom emoji the views draw (EmojiImages).
    AsyncFunction("keepEmojiImage") { (key: String, image: SharedRef<UIImage>) in
      EmojiImages.shared.keep(image.ref, for: key)
    }.runOnQueue(.main)
    // And the GIFs of the animated ones (MovingEmoji). Anything that is no
    // animation is refused, for JS to ask again.
    AsyncFunction("keepMovingEmoji") { (key: String, image: SharedRef<UIImage>, promise: Promise) in
      let picture = image.ref
      MovingEmoji.shared.keep(key, read: { EmojiGif(picture) }) { kept in
        if kept { promise.resolve() } else { promise.reject(NotAnAnimation()) }
      }
    }.runOnQueue(.main)
    AsyncFunction("hasMovingEmoji") { (key: String) in
      MovingEmoji.shared.has(key)
    }.runOnQueue(.main)
    AsyncFunction("forgetEmojiImages") {
      MovingEmoji.shared.forget()
      EmojiImages.shared.forget()
    }.runOnQueue(.main)

    // The first view is the module's default: the timeline's paragraph.
    View(RichTextView.self) {
      Events("onPressLink", "onReveal")
      Prop("doc") { (view: RichTextView, doc: RichDoc) in
        view.doc = doc
      }
    }

    // The composer's field (RichField.tsx).
    View(RichEditorView.self) {
      Events(
        "onEditorChange", "onEditorSelection", "onEditorHeight", "onEditorFocus", "onEditorBlur",
        "onEditorPaste", "onEditorCopy", "onEditorKey")
      Prop("editorStyle") { (view: RichEditorView, style: EditorStyleRecord) in
        view.setStyle(style)
      }
      Prop("placeholder") { (view: RichEditorView, text: String) in
        view.placeholder = text
      }
      Prop("label") { (view: RichEditorView, text: String) in
        view.label = text
      }
      Prop("fieldId") { (view: RichEditorView, id: String) in
        view.fieldId = id
      }
      Prop("autoFocus") { (view: RichEditorView, on: Bool) in
        view.autoFocus = on
      }
      Prop("document") { (view: RichEditorView, document: EditorDocumentRecord) in
        view.setDocument(document)
      }
      Prop("emoji") { (view: RichEditorView, emoji: [String: String]?) in
        view.setEmoji(emoji)
      }
      Prop("emojiFailed") { (view: RichEditorView, failed: Bool) in
        view.setEmojiFailed(failed)
      }
      Prop("reader") { (view: RichEditorView, reader: EditorReaderRecord) in
        view.setReader(reader)
      }

      AsyncFunction("focus") { (view: RichEditorView) in
        view.focus()
      }.runOnQueue(.main)
      AsyncFunction("blur") { (view: RichEditorView) in
        view.blur()
      }.runOnQueue(.main)
      AsyncFunction("replaceBeforeCaret") { (view: RichEditorView, count: Int, text: String) in
        view.replaceBeforeCaret(count, text)
      }.runOnQueue(.main)
      AsyncFunction("format") { (view: RichEditorView, name: String) in
        view.format(name)
      }.runOnQueue(.main)
      AsyncFunction("insertMention") { (view: RichEditorView, count: Int, mention: EditorMentionRecord, after: String) in
        view.insertMention(count, mention, after)
      }.runOnQueue(.main)
      AsyncFunction("replaceSelection") { (view: RichEditorView, text: String, mention: EditorMentionRecord?, after: String) in
        view.replaceSelection(text, mention, after)
      }.runOnQueue(.main)
      AsyncFunction("holdSelection") { (view: RichEditorView) -> [String: Int] in
        view.holdSelection()
      }.runOnQueue(.main)
      AsyncFunction("releaseSelection") { (view: RichEditorView) in
        view.releaseSelection()
      }.runOnQueue(.main)
      AsyncFunction("markMention") { (view: RichEditorView, location: Int, typed: String, mention: EditorMentionRecord) in
        view.markMention(location, typed, mention)
      }.runOnQueue(.main)
      AsyncFunction("linkDraft") { (view: RichEditorView) -> [String: Any]? in
        view.linkDraft()
      }.runOnQueue(.main)
      AsyncFunction("setLink") { (view: RichEditorView, text: String, href: String) in
        view.setLink(text, href)
      }.runOnQueue(.main)
      AsyncFunction("removeLink") { (view: RichEditorView) in
        view.removeLink()
      }.runOnQueue(.main)
      AsyncFunction("insertLines") { (view: RichEditorView, lines: [EditorLineRecord]) in
        view.insertLines(lines.map(\.line))
      }.runOnQueue(.main)
      AsyncFunction("commit") { (view: RichEditorView) -> [[String: Any]] in
        view.commit()
      }.runOnQueue(.main)
    }
  }
}
