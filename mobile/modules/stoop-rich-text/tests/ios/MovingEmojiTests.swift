import ImageIO
import UniformTypeIdentifiers
import XCTest
@testable import StoopEmoji

// How animated emoji play: the frame for a time, the one clock, what is
// kept and when it goes, the same cases as Android's MovingEmojiTests.

// Time that passes only when told, and work that waits to be run.
private final class World {
  var now = 1_000_000
  var timers: [(at: Int, work: () -> Void)] = []
  var decodes: [() -> Void] = []
  var wakes = 0

  lazy var emoji = MovingEmoji(EmojiRuntime(
    now: { self.now },
    after: { delay, work in self.timers.append((self.now + delay, work)) },
    decode: { self.decodes.append($0) },
    main: { $0() }))

  func decode() {
    while !decodes.isEmpty { decodes.removeFirst()() }
  }

  func pass(_ time: Int) {
    let end = now + time
    while let next = timers.indices.filter({ timers[$0].at <= end }).min(by: { timers[$0].at < timers[$1].at }) {
      let timer = timers.remove(at: next)
      now = max(now, timer.at)
      wakes += 1
      timer.work()
      decode()
    }
    now = end
  }
}

private final class File: EmojiFile {
  let timeline: EmojiTimeline
  let size: CGSize
  var decoded: [Int] = []

  init(frames: Int = 4, delay: Int = 100, size: Int = 128) {
    timeline = EmojiTimeline(delays: Array(repeating: delay, count: frames))
    self.size = CGSize(width: size, height: size)
  }

  func frame(_ index: Int, side: Int) -> CGImage? {
    decoded.append(index)
    let canvas = CGContext(
      data: nil, width: index + 1, height: 1, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue)
    return canvas?.makeImage()
  }
}

private final class Paragraph: EmojiPlace {
  var arrived = 0
  var moves: [Set<String>] = []
  func emojiArrived() { arrived += 1 }
  func emojiMoved(_ keys: Set<String>) { moves.append(keys) }
}

final class MovingEmojiTests: XCTestCase {
  private let world = World()
  private var emoji: MovingEmoji { world.emoji }

  // Held, as a view in the list is.
  private var views: [Paragraph] = []

  private func keep(_ key: String, _ file: EmojiFile) {
    emoji.keep(key, read: { file }) { _ in }
    world.decode()
  }

  private func shown(_ side: Int = 50, _ keys: String...) -> Paragraph {
    let view = Paragraph()
    views.append(view)
    emoji.hold(view, Dictionary(uniqueKeysWithValues: keys.map { ($0, side) }))
    emoji.see(view, true)
    return view
  }
  private func index(_ key: String) -> Int? { emoji.image(key).map { $0.width - 1 } }

  func testFrameGoesByTheTime() {
    let timeline = EmojiTimeline(delays: [50, 200, 100])
    XCTAssertEqual([0, 49, 50, 249, 250, 349, 350].map { timeline.frame(at: $0).index }, [0, 0, 1, 1, 2, 2, 0])
    XCTAssertEqual(timeline.frame(at: 360).until, 400)
    XCTAssertEqual(timeline.frame(at: 300).until, 350)
  }

  func testTooShortADelayIsTheDefault() {
    let timeline = EmojiTimeline(delays: [0, 10, 20])
    XCTAssertEqual((0..<3).map(timeline.delay), [100, 100, 20])
  }

  func testTicksKeepToOneGrid() {
    XCTAssertEqual(EmojiClock.tick(for: 100, after: 0), 132)
    XCTAssertEqual(EmojiClock.tick(for: 0, after: 100), 132)
    XCTAssertEqual(EmojiClock.tick(for: 132, after: 132), 165)
  }

  func testPlaysOnceDecodedAndGoesRound() {
    let file = File()
    keep("party", file)
    let view = shown(50, "party")
    XCTAssertNil(emoji.image("party"), "the still shows until then")
    world.decode()
    XCTAssertEqual(view.arrived, 1)
    XCTAssertEqual(index("party"), 0)
    world.pass(50)
    for expected in [1, 2, 3, 0, 1] {
      world.pass(100)
      XCTAssertEqual(index("party"), expected)
    }
    XCTAssertEqual(file.decoded, [0, 1, 2, 3], "each decoded once")
  }

  func testGifsOfOnePaceAreOneRedraw() {
    keep("party", File())
    keep("wave", File())
    let view = shown(50, "party", "wave")
    world.decode()
    view.moves = []
    world.wakes = 0
    world.pass(1050)
    XCTAssertEqual(view.moves, Array(repeating: ["party", "wave"], count: 10))
    XCTAssertEqual(world.wakes, 10, "and the clock sleeps in between")
  }

  func testAFastGifGoesAtTheClocksPace() {
    keep("party", File(frames: 10, delay: 20))
    let view = shown(50, "party")
    world.decode()
    view.moves = []
    world.pass(990)
    XCTAssertEqual(view.moves.count, 30)
  }

  func testClockStopsWhenNoneIsSeen() {
    keep("party", File())
    let view = shown(50, "party")
    let other = shown(50, "party")
    world.decode()
    XCTAssertNotNil(emoji.ticking)
    emoji.see(view, false)
    XCTAssertNotNil(emoji.ticking)
    emoji.see(other, false)
    XCTAssertNil(emoji.ticking)
    view.moves = []
    world.pass(500)
    XCTAssertEqual(view.moves, [])
    emoji.see(view, true)
    XCTAssertNotNil(emoji.ticking)
    XCTAssertEqual(view.moves, [["party"]], "caught up as it is seen")
    // A cover closing over it takes it out of the paragraph.
    emoji.hold(view, [:])
    XCTAssertNil(emoji.ticking)
  }

  func testALongGifIsDecodedAFewAhead() {
    let file = File(frames: 500)
    keep("party", file)
    let view = shown(60, "party")
    world.decode()
    XCTAssertEqual(view.arrived, 1)
    XCTAssertEqual(emoji.bytes, 0)
    let before = index("party")!
    world.pass(1000)
    XCTAssertEqual(index("party"), before + 10)
    XCTAssertEqual(file.decoded, Array(0...(before + 10 + EmojiLimits.ahead)))
    // Back after a while, it carries on rather than racing to catch up.
    emoji.see(view, false)
    world.pass(5000)
    emoji.see(view, true)
    world.pass(100)
    XCTAssertLessThanOrEqual(index("party")!, before + 13)
  }

  func testLongestUnseenMakesRoom() {
    // 1.9 MB each: six fit.
    let frames = 48
    for key in ["a", "b", "c", "d", "e", "f"] {
      keep(key, File(frames: frames))
      let view = shown(100, key)
      world.decode()
      emoji.see(view, false)
      world.pass(10)
    }
    XCTAssertEqual(emoji.bytes, 6 * 100 * 100 * 4 * frames)
    keep("g", File(frames: frames))
    _ = shown(100, "g")
    world.decode()
    XCTAssertEqual(emoji.bytes, 6 * 100 * 100 * 4 * frames)
    XCTAssertNotNil(emoji.image("a"), "its last image stays in its place")
    let again = File(frames: frames)
    keep("h", again)
    for key in ["b", "c", "d", "e", "f"] { _ = shown(100, key) }
    let last = shown(100, "h")
    world.decode()
    XCTAssertEqual(emoji.bytes, 6 * 100 * 100 * 4 * frames, "those in sight are not dropped")
    XCTAssertEqual(last.arrived, 1, "so it plays a few frames ahead")
    XCTAssertEqual(again.decoded.count, EmojiLimits.ahead + 1)
  }

  func testFramesGoWhenUnseenAndTheFileWhenUnheld() {
    keep("party", File())
    let view = shown(50, "party")
    world.decode()
    emoji.see(view, false)
    world.pass(2 * EmojiLimits.idle)
    XCTAssertEqual(emoji.bytes, 0)
    XCTAssertTrue(emoji.has("party"))
    emoji.see(view, true)
    world.decode()
    XCTAssertGreaterThan(emoji.bytes, 0)
    emoji.release(ObjectIdentifier(view))
    world.pass(2 * EmojiLimits.idle)
    XCTAssertFalse(emoji.has("party"))
    XCTAssertEqual(world.timers.count, 0)
  }

  func testMemoryWarningKeepsNone() {
    let file = File()
    keep("party", file)
    let view = shown(50, "party")
    world.decode()
    emoji.easeMemory()
    XCTAssertEqual(emoji.bytes, 0)
    XCTAssertNotNil(emoji.image("party"))
    world.decode()
    let moves = view.moves.count
    world.pass(1050)
    XCTAssertGreaterThanOrEqual(view.moves.count, moves + 10, "it plays on")
    XCTAssertEqual(emoji.bytes, 0)
  }

  func testLargerPlaceIsDecodedAgain() {
    let file = File()
    keep("party", file)
    _ = shown(50, "party")
    world.decode()
    _ = shown(80, "party")
    XCTAssertNotNil(emoji.image("party"))
    world.decode()
    XCTAssertEqual(emoji.bytes, 80 * 80 * 4 * 4)
    _ = shown(50, "party")
    world.decode()
    XCTAssertEqual(file.decoded.count, 8)
  }

  func testSmallAgainOnceTheLargePlaceIsGone() {
    // Too many to keep at the large size, few enough at the small one.
    let file = File(frames: 100)
    keep("party", file)
    let large = shown(90, "party")
    world.decode()
    XCTAssertEqual(emoji.bytes, 0)
    emoji.release(ObjectIdentifier(large))
    let small = shown(60, "party")
    emoji.see(small, false)
    world.pass(2 * EmojiLimits.idle)
    emoji.see(small, true)
    world.decode()
    XCTAssertEqual(emoji.bytes, 60 * 60 * 4 * 100)
  }

  func testForgetStopsAndDropsWhatLandsAfter() {
    keep("party", File())
    let view = shown(50, "party")
    emoji.forget()
    world.decode()
    XCTAssertNil(emoji.image("party"))
    XCTAssertNil(emoji.ticking)
    XCTAssertEqual(view.arrived, 0)
    XCTAssertFalse(emoji.has("party"))
    var kept: [Bool] = []
    emoji.keep("party", read: { File() }) { kept.append($0) }
    emoji.forget()
    world.decode()
    XCTAssertFalse(emoji.has("party"), "nor one being read")
    emoji.keep("party", read: { nil }) { kept.append($0) }
    world.decode()
    XCTAssertEqual(kept, [false, false])
  }

  func testReadsAGif() throws {
    let data = NSMutableData()
    let out = try XCTUnwrap(CGImageDestinationCreateWithData(data, UTType.gif.identifier as CFString, 2, nil))
    for shade in [0.0, 1.0] {
      let canvas = CGContext(
        data: nil, width: 120, height: 60, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue)!
      canvas.setFillColor(red: shade, green: 0, blue: 0, alpha: 1)
      canvas.fill(CGRect(x: 0, y: 0, width: 120, height: 60))
      let delay = [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: 0.25]] as CFDictionary
      CGImageDestinationAddImage(out, canvas.makeImage()!, delay)
    }
    CGImageDestinationFinalize(out)
    let gif = try XCTUnwrap(EmojiGif(data as Data))
    XCTAssertEqual(gif.timeline.count, 2)
    XCTAssertEqual(gif.timeline.delay(0), 250)
    let frame = try XCTUnwrap(gif.frame(1, side: 60))
    XCTAssertEqual([frame.width, frame.height], [60, 30])
    XCTAssertEqual(gif.bytes(side: 60), 60 * 30 * 4 * 2)
    let whole = try XCTUnwrap(gif.frame(0, side: 400))
    XCTAssertEqual(whole.width, 120, "never larger than it is")
    XCTAssertNil(EmojiGif(Data("<html>".utf8)))
  }
}
