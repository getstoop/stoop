import CoreText
import UIKit

// What a line's block draws under the words: a code block's box, a
// quote's bar, a list item's bullet or number (Blocks.runs, Blocks.marker
// say which; this finds where each line was laid out). The boxes behind
// words (inline code, pills, spoilers) are RichLayoutManager's, drawn on
// top. Nothing here is text, so the caret and selection never meet it.
//
// And a custom emoji's image in place of its words (.stoopEmoji): the
// first character's glyph is laid out as a space the width of the
// emoji's square, the rest take no room, and the image is drawn in the
// square, centred on the line of the font beside it, as in a message.
// The words stay the text, so the caret, the selection, the keyboard and
// a screen reader meet them as they meet any pill's. A line breaks on
// either side of one, at its edges (Mentions.emojiEdge), never inside.
final class EditorLayoutManager: RichLayoutManager, NSLayoutManagerDelegate {
  var styler: EditorStyler?

  override init() {
    super.init()
    delegate = self
    // No kerning makes room for a pill's pad in the field: drawn over its
    // neighbours on both sides, a ring clears the words it holds.
    padsPastEnd = true
  }

  required init?(coder: NSCoder) { nil }

  private func emojiMark(at index: Int) -> EmojiMark? {
    guard let storage = textStorage, index >= 0, index < storage.length else { return nil }
    return storage.attribute(.stoopEmoji, at: index, effectiveRange: nil) as? EmojiMark
  }

  func layoutManager(
    _ layoutManager: NSLayoutManager, shouldGenerateGlyphs glyphs: UnsafePointer<CGGlyph>,
    properties: UnsafePointer<NSLayoutManager.GlyphProperty>, characterIndexes: UnsafePointer<Int>,
    font: UIFont, forGlyphRange glyphRange: NSRange
  ) -> Int {
    guard let storage = textStorage else { return 0 }
    let string = storage.string as NSString
    var shapes = Array(UnsafeBufferPointer(start: glyphs, count: glyphRange.length))
    var changed = Array(UnsafeBufferPointer(start: properties, count: glyphRange.length))
    var any = false
    for index in 0..<glyphRange.length {
      let character = characterIndexes[index]
      if let mark = emojiMark(at: character) {
        changed[index] = emojiMark(at: character - 1) === mark ? .null : .controlCharacter
        any = true
      } else if string.character(at: character) == Mentions.edgeCharacter {
        // An emoji drawn as its words (its image would not load, or the
        // server no longer has it): its edges are colons.
        shapes[index] = colonGlyph(font)
        changed[index] = []
        any = true
      }
    }
    guard any else { return 0 }
    changed.withUnsafeBufferPointer { flags in
      shapes.withUnsafeBufferPointer { drawn in
        setGlyphs(drawn.baseAddress!, properties: flags.baseAddress!, characterIndexes: characterIndexes, font: font, forGlyphRange: glyphRange)
      }
    }
    return glyphRange.length
  }

  private func colonGlyph(_ font: UIFont) -> CGGlyph {
    var colon: UniChar = 0x3A
    var glyph: CGGlyph = 0
    CTFontGetGlyphsForCharacters(font as CTFont, &colon, &glyph, 1)
    return glyph
  }

  func layoutManager(
    _ layoutManager: NSLayoutManager, shouldUse action: NSLayoutManager.ControlCharacterAction,
    forControlCharacterAt charIndex: Int
  ) -> NSLayoutManager.ControlCharacterAction {
    emojiMark(at: charIndex) != nil ? .whitespace : action
  }

  func layoutManager(
    _ layoutManager: NSLayoutManager, boundingBoxForControlGlyphAt glyphIndex: Int, for textContainer: NSTextContainer,
    proposedLineFragment proposedRect: CGRect, glyphPosition position: CGPoint, characterIndex charIndex: Int
  ) -> CGRect {
    let side = emojiMark(at: charIndex)?.side ?? 0
    return CGRect(x: position.x, y: position.y - side, width: side, height: side)
  }

  // Never inside a custom emoji, drawn as its image or as its words.
  func layoutManager(_ layoutManager: NSLayoutManager, shouldBreakLineByWordBeforeCharacterAt charIndex: Int) -> Bool {
    guard let storage = textStorage, let box = Mentions.at(storage, charIndex), box.isEmoji else { return true }
    return Mentions.at(storage, charIndex - 1) !== box
  }

  override func drawGlyphs(forGlyphRange glyphsToShow: NSRange, at origin: CGPoint) {
    super.drawGlyphs(forGlyphRange: glyphsToShow, at: origin)
    guard let storage = textStorage else { return }
    let characters = characterRange(forGlyphRange: glyphsToShow, actualGlyphRange: nil)
    storage.enumerateAttribute(.stoopEmoji, in: characters) { value, range, _ in
      guard let mark = value as? EmojiMark, let key = mark.key, let image = EmojiImages.shared.image(key) else { return }
      // From its first character, which holds its square.
      var first = range.location
      while emojiMark(at: first - 1) === mark { first -= 1 }
      let glyph = glyphIndexForCharacter(at: first)
      let fragment = lineFragmentRect(forGlyphAt: glyph, effectiveRange: nil)
      let font = storage.attribute(.font, at: first, effectiveRange: nil) as? UIFont ?? UIFont.systemFont(ofSize: 17)
      // location(forGlyphAt:) carries the baseline offset.
      let place = location(forGlyphAt: glyph)
      let baseline = fragment.minY + place.y + origin.y
      let bottom = EmojiBox.bottom(side: mark.side, ascender: font.ascender, descender: font.descender)
      image.draw(in: CGRect(x: fragment.minX + place.x + origin.x, y: baseline - bottom - mark.side, width: mark.side, height: mark.side))
    }
  }

  // Drawn again when an emoji it holds has its image.
  func emojiArrived(_ key: String) {
    guard let storage = textStorage else { return }
    var shown: [NSRange] = []
    storage.enumerateAttribute(.stoopEmoji, in: NSRange(location: 0, length: storage.length)) { value, range, _ in
      if (value as? EmojiMark)?.key == key { shown.append(range) }
    }
    for range in shown { invalidateDisplay(forCharacterRange: range) }
  }

  override func drawBackground(forGlyphRange glyphsToShow: NSRange, at origin: CGPoint) {
    if let storage = textStorage, let container = textContainers.first, let styler = styler {
      drawBlocks(storage, container, styler.style, origin)
    }
    super.drawBackground(forGlyphRange: glyphsToShow, at: origin)
  }

  private struct Line {
    let block: BlockBox
    let rect: CGRect
    let baseline: CGFloat
  }

  // Every line with its block and where it was laid out. A composer holds
  // a few thousand characters at most, so the whole text is walked.
  private func laidOutLines(_ storage: NSTextStorage) -> [Line] {
    var lines: [Line] = []
    Document.forEachLine(storage.string as NSString) { range, _ in
      guard range.length > 0 else { return }
      let block = Blocks.at(storage, line: range)
      guard block.block != .paragraph else {
        lines.append(Line(block: block, rect: .zero, baseline: 0))
        return
      }
      let glyphs = glyphRange(forCharacterRange: range, actualCharacterRange: nil)
      var rect = CGRect.null
      var baseline: CGFloat = 0
      enumerateLineFragments(forGlyphRange: glyphs) { fragment, _, _, lineGlyphs, _ in
        if rect.isNull { baseline = fragment.minY + self.location(forGlyphAt: lineGlyphs.location).y }
        rect = rect.union(fragment)
      }
      lines.append(Line(block: block, rect: rect, baseline: baseline))
    }
    return lines
  }

  private func drawBlocks(_ storage: NSTextStorage, _ container: NSTextContainer, _ style: EditorStyleRecord, _ origin: CGPoint) {
    let lines = laidOutLines(storage)
    let blocks = lines.map(\.block)
    let width = container.size.width
    for run in Blocks.runs(blocks) {
      let rect = lines[run.first...run.last].reduce(CGRect.null) { $0.union($1.rect) }
      guard !rect.isNull else { continue }
      switch run.kind {
      case .code:
        let box = CGRect(x: 0, y: rect.minY, width: width, height: rect.height).offsetBy(dx: origin.x, dy: origin.y)
        let path = UIBezierPath(roundedRect: box.insetBy(dx: 0.5, dy: 0.5), cornerRadius: CGFloat(style.radius) + 2)
        style.raised.setFill()
        path.fill()
        style.border.setStroke()
        path.lineWidth = 1
        path.stroke()
      case .quote:
        style.border.setFill()
        UIRectFill(CGRect(x: origin.x, y: rect.minY + origin.y, width: CGFloat(style.quoteBarWidth), height: rect.height))
      default:
        break
      }
    }
    let font = UIFont.monospacedDigitSystemFont(ofSize: CGFloat(style.fontSize), weight: .regular)
    let attrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: style.mutedColor]
    for (index, line) in lines.enumerated() {
      guard let marker = Blocks.marker(blocks, at: index) else { continue }
      // Right-aligned in the indent, on the line's baseline.
      let size = (marker as NSString).size(withAttributes: attrs)
      let indent = CGFloat(style.listIndent) * CGFloat(line.block.depth + 1)
      let point = CGPoint(x: indent - 6 - size.width + origin.x, y: line.baseline - font.ascender + origin.y)
      (marker as NSString).draw(at: point, withAttributes: attrs)
    }
  }
}
