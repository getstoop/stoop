import CoreGraphics

// An animated emoji's file: its frames, decoded one at a time off the main
// thread.
protocol EmojiFile: AnyObject {
  var timeline: EmojiTimeline { get }
  var size: CGSize { get }
  // A frame inside a square of `side` pixels, never larger than it is.
  func frame(_ index: Int, side: Int) -> CGImage?
}

extension EmojiFile {
  func pixels(side: Int) -> (width: Int, height: Int) {
    let scale = min(1, CGFloat(side) / max(size.width, size.height))
    return (max(1, Int((size.width * scale).rounded())), max(1, Int((size.height * scale).rounded())))
  }

  // What all its frames take at a size.
  func bytes(side: Int) -> Int {
    let (width, height) = pixels(side: side)
    return width * height * 4 * timeline.count
  }
}

// One animated emoji, however many places show it (MovingEmoji).
final class EmojiPlayer {
  enum Frames {
    case none
    // All of them, on their way.
    case loading
    case kept([CGImage])
    // Too many to keep: the next few, `next` the one to decode after them
    // and `asked` how many are on their way.
    case ahead([(index: Int, image: CGImage)], next: Int, asked: Int)
  }

  let file: EmojiFile
  var frames = Frames.none
  // The kept frames' bytes, counted from when they are asked for.
  var bytes = 0
  // The pixels a side the frames are decoded for, 0 with none.
  var side = 0
  // Counts what `frames` has been set to: a decode that lands after it
  // changed is dropped.
  var version = 0
  // What shows now; it stays when the frames are dropped.
  private(set) var image: CGImage?
  var playing = false
  var lastSeen = 0
  // When the image next changes.
  private(set) var due = 0

  init(file: EmojiFile) {
    self.file = file
  }

  func drop() {
    frames = .none
    bytes = 0
    side = 0
    version += 1
  }

  // The image for a time; true when it changed.
  func advance(to now: Int) -> Bool {
    switch frames {
    case .none, .loading:
      return false
    case .kept(let all):
      let turn = file.timeline.frame(at: now)
      due = turn.until
      if image === all[turn.index] { return false }
      image = all[turn.index]
      return true
    case .ahead(var ready, let next, let asked):
      // Late or just back, it carries on from where it was.
      guard now >= due, !ready.isEmpty else { return false }
      let turn = ready.removeFirst()
      image = turn.image
      frames = .ahead(ready, next: next, asked: asked)
      due = max(due, now - EmojiClock.period) + file.timeline.delay(turn.index)
      return true
    }
  }
}
