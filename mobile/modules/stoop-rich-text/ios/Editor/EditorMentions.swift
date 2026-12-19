import Foundation

// Mentions as pills: who a mention names, held on each character of the
// words it shows as (.editorMention), the same box on all of them. A pill
// is one unit: the caret never rests inside it, a change that would cut
// into it takes it whole, and words no longer the handle are no longer a
// pill. A custom emoji is a pill too, its words its :name:, which the
// field draws as the emoji's image in their place (EditorStyler,
// EditorDecorations), so it is one unit as any pill is, and words again
// wherever a pill becomes its words. Its two colons are held as U+FFFC
// (`emojiEdge`, the same length): TextKit never breaks a line before a
// colon, even after a space, and lets one break on either side of this.
// A U+FFFC anywhere else is a colon again (`spellEdges`).
final class MentionBox: NSObject {
  let mention: EditorMention

  init(_ mention: EditorMention) {
    self.mention = mention
  }

  // How it reads: #name for a channel, :name: for a custom emoji, @handle
  // for the rest (core mentionText).
  var words: String {
    switch mention.kind {
    case "channel": return "#" + mention.handle
    case "emoji": return ":" + mention.handle + ":"
    default: return "@" + mention.handle
    }
  }

  var isEmoji: Bool { mention.kind == "emoji" }

  // The characters the field holds for it: its words, a custom emoji's
  // colons as U+FFFC.
  var shown: String { isEmoji ? Mentions.emojiEdge + mention.handle + Mentions.emojiEdge : words }

  // Equal only to itself: two pills of the same person side by side stay
  // two runs, not one the storage joined.
}

enum Mentions {
  static let emojiEdge = "\u{FFFC}"
  static let edgeCharacter: unichar = 0xFFFC

  // Text from outside the field (a load, a paste, typing, dictation) with
  // any U+FFFC taken out: only the field's own emoji hold one.
  static func withoutEdges(_ words: String) -> String {
    words.replacingOccurrences(of: emojiEdge, with: "")
  }

  static func at(_ text: NSAttributedString, _ index: Int) -> MentionBox? {
    guard index >= 0, index < text.length else { return nil }
    return text.attribute(.editorMention, at: index, effectiveRange: nil) as? MentionBox
  }

  // The whole of the pill holding `index`.
  static func range(_ text: NSAttributedString, ofPillAt index: Int) -> NSRange? {
    guard let box = at(text, index) else { return nil }
    var start = index
    while start > 0, at(text, start - 1) === box { start -= 1 }
    var end = index + 1
    while end < text.length, at(text, end) === box { end += 1 }
    return NSRange(location: start, length: end - start)
  }

  // The pill whose words hold `location` strictly inside them (not at
  // their edges).
  static func pill(_ text: NSAttributedString, around location: Int) -> NSRange? {
    guard location > 0, let box = at(text, location), at(text, location - 1) === box else { return nil }
    return range(text, ofPillAt: location)
  }

  static func isWholePill(_ text: NSAttributedString, _ range: NSRange) -> Bool {
    guard range.length > 0, let whole = self.range(text, ofPillAt: range.location) else { return false }
    return whole == range
  }

  // A range grown to take every pill it cuts into whole; an insertion
  // inside a pill moved to its end.
  static func whole(_ text: NSAttributedString, _ range: NSRange) -> NSRange {
    if range.length == 0 {
      if let pill = pill(text, around: range.location) { return NSRange(location: NSMaxRange(pill), length: 0) }
      return range
    }
    var start = range.location
    var end = NSMaxRange(range)
    if let pill = pill(text, around: start) { start = pill.location }
    if let pill = pill(text, around: end) { end = NSMaxRange(pill) }
    return NSRange(location: start, length: end - start)
  }

  // Where a selection's edge rests when it lands at `at`, having been at
  // `was`: never inside a pill. It goes on past the pill the way it was
  // moving (stepped left from a pill's end, to its start), or to the
  // nearer edge when it jumped there (a tap).
  static func edge(_ text: NSAttributedString, at: Int, was: Int) -> Int {
    guard let pill = pill(text, around: at) else { return at }
    if was <= pill.location { return NSMaxRange(pill) }
    if was >= NSMaxRange(pill) { return pill.location }
    return at - pill.location < NSMaxRange(pill) - at ? pill.location : NSMaxRange(pill)
  }

  // A pill whose words were changed (typed into, cut short, joined) is no
  // longer the pill: its box comes off and the words stay as text.
  static func dropBroken(_ text: NSMutableAttributedString, in range: NSRange) {
    let string = text.string as NSString
    var boxes: [MentionBox] = []
    text.enumerateAttribute(.editorMention, in: range) { value, _, _ in
      if let box = value as? MentionBox, !boxes.contains(where: { $0 === box }) { boxes.append(box) }
    }
    for box in boxes {
      var ranges: [NSRange] = []
      text.enumerateAttribute(.editorMention, in: NSRange(location: 0, length: text.length)) { value, part, _ in
        if let other = value as? MentionBox, other === box { ranges.append(part) }
      }
      if ranges.count == 1, string.substring(with: ranges[0]) == box.shown { continue }
      for part in ranges { text.removeAttribute(.editorMention, range: part) }
    }
    spellEdges(text, in: range)
  }

  // Each emoji edge no longer in a custom emoji made a colon again: a
  // pill made its words, or its characters put back without it (iOS's
  // undo, a paste from another app).
  static func spellEdges(_ text: NSMutableAttributedString, in range: NSRange) {
    let string = text.string as NSString
    for index in range.location..<min(NSMaxRange(range), text.length) where string.character(at: index) == edgeCharacter {
      if (at(text, index)?.isEmoji ?? false) { continue }
      text.replaceCharacters(in: NSRange(location: index, length: 1), with: ":")
    }
  }

  // A range's characters as words: each emoji edge a colon.
  static func words(_ text: NSAttributedString, in range: NSRange) -> String {
    (text.string as NSString).substring(with: range).replacingOccurrences(of: emojiEdge, with: ":")
  }

  // A pick: the characters in `range` replaced by the pill, then `after`
  // (its space), all in `attributes`; the caret's place after them.
  static func put(
    _ text: NSMutableAttributedString, in range: NSRange, _ mention: EditorMention, after: String,
    attributes: [NSAttributedString.Key: Any]
  ) -> Int {
    let shown = MentionBox(mention).shown as NSString
    text.replaceCharacters(in: range, with: NSAttributedString(string: (shown as String) + after, attributes: attributes))
    make(text, in: NSRange(location: range.location, length: shown.length), mention)
    return range.location + shown.length + (after as NSString).length
  }

  // The words at `range` made the pill: unlinked, one box.
  static func make(_ text: NSMutableAttributedString, in range: NSRange, _ mention: EditorMention) {
    Links.remove(text, in: range)
    text.addAttribute(.editorMention, value: MentionBox(mention), range: range)
  }

  // Pills in a range made their words (a code block, inline code, a link
  // and a link typed in full hold none).
  static func drop(_ text: NSMutableAttributedString, in range: NSRange) {
    text.removeAttribute(.editorMention, range: range)
    spellEdges(text, in: range)
  }

  // Whether any pill lies in the range.
  static func any(_ text: NSAttributedString, in range: NSRange) -> Bool {
    var found = false
    text.enumerateAttribute(.editorMention, in: range) { value, _, stop in
      if value != nil {
        found = true
        stop.pointee = true
      }
    }
    return found
  }

  // The text of a range with each pill's words as U+FFFC, so the mention
  // list's query can't start inside one and every index still counts.
  static func masked(_ text: NSAttributedString, in range: NSRange) -> String {
    let string = text.string as NSString
    var out = ""
    text.enumerateAttribute(.editorMention, in: range) { value, part, _ in
      if value is MentionBox {
        out += String(repeating: "\u{FFFC}", count: part.length)
      } else {
        out += string.substring(with: part)
      }
    }
    return out
  }

  // Each custom emoji meeting a range, whole, with its box.
  static func emoji(_ text: NSAttributedString, meeting range: NSRange) -> [(range: NSRange, box: MentionBox)] {
    var found: [(range: NSRange, box: MentionBox)] = []
    text.enumerateAttribute(.editorMention, in: range) { value, part, _ in
      guard let box = value as? MentionBox, box.isEmoji, found.last?.box !== box,
        let whole = self.range(text, ofPillAt: part.location)
      else { return }
      found.append((whole, box))
    }
    return found
  }

  // Custom emoji the server no longer has become their :name: words, as
  // on web. `known` holds the IDs it has.
  static func dropRemovedEmoji(_ text: NSMutableAttributedString, known: Set<String>) {
    for pill in emoji(text, meeting: NSRange(location: 0, length: text.length)) where !known.contains(pill.box.mention.id) {
      drop(text, in: pill.range)
    }
  }

  // MARK: @channel and @here

  // Typed words, never pills (they name nobody, core/mentions.ts), drawn
  // ringed where they are the reader's to use, as web's composer draws
  // them: each one in a range that is plain words, not a pill, not code
  // and not in a bare address (which the message reads as a link,
  // mentioning nobody). As core's EVERYONE_WORD, with its \b spelled out so a letter
  // past ASCII ends the word as it does there.
  private static let everyoneWord = try! NSRegularExpression(
    pattern: "(?<![a-z0-9_@])@(?:channel|here)(?![a-z0-9_])", options: [.caseInsensitive])

  static func everyone(_ text: NSAttributedString, in range: NSRange) -> [NSRange] {
    let addresses = Links.bareAddresses(text, in: range)
    return everyoneWord.matches(in: text.string, range: range).map(\.range).filter { found in
      if addresses.contains(where: { NSIntersectionRange($0, found).length > 0 }) { return false }
      var plain = true
      text.enumerateAttributes(in: found) { _, part, stop in
        if at(text, part.location) != nil || Marks.at(text, part.location).contains(.code) {
          plain = false
          stop.pointee = true
        }
      }
      return plain
    }
  }

  // MARK: Look

  // As a message draws them (MessageBody/native.ts): a #channel link a
  // filled pill; a mention that reaches the reader (their own, or
  // @channel and @here) ringed, the ring inside the pill's edge so it
  // takes no room; anyone else's the accent words alone. A group is
  // never ringed: the message alone doesn't say the reader is in it,
  // and the composer draws mentions as the message will. `reader` is
  // the reader's user ID ("" while unknown).
  static func fill(_ mention: EditorMention, reader: String) -> CharLook.Fill? {
    switch mention.kind {
    case "channel": return .mention
    case "person" where !reader.isEmpty && mention.id == reader: return .ring
    default: return nil
    }
  }

  // A custom emoji takes no pill's look: its image is drawn instead.
  static func look(_ box: MentionBox, reader: String, into look: inout CharLook) {
    guard !box.isEmoji else { return }
    look.semibold = true
    look.color = .accent
    look.fill = fill(box.mention, reader: reader)
  }

  static func everyoneLook(into look: inout CharLook) {
    look.semibold = true
    look.color = .accent
    look.fill = .ring
  }
}
