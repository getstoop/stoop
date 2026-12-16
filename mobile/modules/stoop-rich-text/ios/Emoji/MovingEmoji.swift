import CoreGraphics
import Foundation

// A paragraph that shows animated emoji.
protocol EmojiPlace: AnyObject {
  // One has its first image: its place in the words is left empty from now
  // on, and the image goes over it.
  func emojiArrived()
  func emojiMoved(_ keys: Set<String>)
}

// Where the work is done and what time it is, so the tests can say.
struct EmojiRuntime {
  var now: () -> Int
  var after: (Int, @escaping () -> Void) -> Void
  var decode: (@escaping () -> Void) -> Void
  var main: (@escaping () -> Void) -> Void

  static let app: EmojiRuntime = {
    let queue = DispatchQueue(label: "org.getstoop.emoji", qos: .userInitiated)
    return EmojiRuntime(
      now: { Int(DispatchTime.now().uptimeNanoseconds / 1_000_000) },
      after: { delay, work in DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(delay), execute: work) },
      decode: { work in queue.async { autoreleasepool(invoking: work) } },
      main: { work in DispatchQueue.main.async(execute: work) })
  }()
}

// The images that show change on these ticks only, about 30 a second, so
// several changing are one redraw.
enum EmojiClock {
  static let period = 33

  static func tick(for due: Int, after now: Int) -> Int {
    max((due + period - 1) / period, now / period + 1) * period
  }
}

enum EmojiLimits {
  // One GIF's frames: about 130 at a message's size. A longer one is
  // decoded a few frames ahead as it plays.
  static let one = 2 << 20
  // All of them: twenty or so different ones, each some forty frames.
  static let all = 12 << 20
  static let ahead = 3
  // How long one nobody sees is kept, in milliseconds.
  static let idle = 30_000
}

// The animated emoji in messages, by the key JS gave each
// (api/movingEmoji loads them): one player each, all on one clock, which
// stops when none is in sight. Used on the main thread only.
final class MovingEmoji {
  static let shared = MovingEmoji(.app)

  private struct Place {
    weak var view: EmojiPlace?
    // The pixels a side each is drawn at.
    var sides: [String: Int]
    var seen: Bool
  }

  private let runtime: EmojiRuntime
  private var players: [String: EmojiPlayer] = [:]
  private var places: [ObjectIdentifier: Place] = [:]
  // When the clock next ticks; nil while it is stopped.
  private(set) var ticking: Int?
  private var tidying = false
  // Counts sign-outs: a file being read across one isn't kept.
  private var forgotten = 0

  init(_ runtime: EmojiRuntime) {
    self.runtime = runtime
  }

  func image(_ key: String) -> CGImage? { players[key]?.image }

  var bytes: Int { players.values.reduce(0) { $0 + $1.bytes } }

  // MARK: Files

  // Read off the main thread; `done` says whether it was one, and kept.
  func keep(_ key: String, read: @escaping () -> EmojiFile?, done: @escaping (Bool) -> Void) {
    let round = forgotten
    runtime.decode { [runtime] in
      let file = read()
      runtime.main {
        guard let file = file, round == self.forgotten else { return done(false) }
        let player = EmojiPlayer(file: file)
        player.lastSeen = runtime.now()
        self.players[key] = player
        self.refresh(key)
        self.tidySoon()
        done(true)
      }
    }
  }

  // Asked before loading one, for a paragraph about to show it.
  func has(_ key: String) -> Bool {
    players[key]?.lastSeen = runtime.now()
    return players[key] != nil
  }

  func forget() {
    forgotten += 1
    for player in players.values { player.drop() }
    players = [:]
    ticking = nil
  }

  // MARK: Places

  func hold(_ view: EmojiPlace, _ sides: [String: Int]) {
    let id = ObjectIdentifier(view)
    let before = places[id]
    places[id] = Place(view: view, sides: sides, seen: before?.seen ?? false)
    for key in Set(sides.keys).union(before?.sides.keys ?? [:].keys) { refresh(key) }
  }

  func release(_ id: ObjectIdentifier) {
    guard let place = places.removeValue(forKey: id) else { return }
    for key in place.sides.keys { refresh(key) }
    tidySoon()
  }

  func see(_ view: EmojiPlace, _ seen: Bool) {
    let id = ObjectIdentifier(view)
    guard let place = places[id], place.seen != seen else { return }
    places[id]?.seen = seen
    for key in place.sides.keys { refresh(key) }
    if seen { view.emojiMoved(Set(place.sides.keys)) }
  }

  // The size of the largest place in sight one has, nil with none.
  private func largest(_ key: String) -> Int? {
    places.values.filter(\.seen).compactMap { $0.sides[key] }.max()
  }

  // Plays or stops one, by who sees it now.
  private func refresh(_ key: String) {
    guard let player = players[key] else { return }
    guard let side = largest(key) else {
      if player.playing {
        player.playing = false
        player.lastSeen = runtime.now()
        tidySoon()
      }
      schedule()
      return
    }
    player.playing = true
    if side > player.side { player.drop() }
    if case .none = player.frames {
      player.side = side
      load(key, player)
    }
    schedule()
  }

  // MARK: Frames

  private func load(_ key: String, _ player: EmojiPlayer) {
    let file = player.file
    let side = player.side
    let bytes = file.bytes(side: side)
    guard bytes <= EmojiLimits.one, makeRoom(for: bytes) else {
      player.frames = .ahead([], next: 0, asked: 0)
      fill(key, player)
      return
    }
    player.frames = .loading
    player.bytes = bytes
    let version = player.version
    runtime.decode { [runtime] in
      var all: [CGImage] = []
      for index in 0..<file.timeline.count {
        // One that won't decode repeats the one before.
        if let frame = file.frame(index, side: side) ?? all.last { all.append(frame) }
      }
      runtime.main { [weak self] in
        guard let self = self, player.version == version else { return }
        player.frames = .kept(all)
        self.arrived(key, player)
      }
    }
  }

  private func fill(_ key: String, _ player: EmojiPlayer) {
    guard case .ahead(let ready, var next, var asked) = player.frames else { return }
    let file = player.file
    let side = player.side
    let version = player.version
    while ready.count + asked < EmojiLimits.ahead {
      let index = next
      next = (next + 1) % file.timeline.count
      asked += 1
      runtime.decode { [runtime] in
        let frame = file.frame(index, side: side)
        runtime.main { [weak self] in
          guard let self = self, player.version == version,
            case .ahead(let ready, let next, let asked) = player.frames
          else { return }
          guard let frame = frame ?? ready.last?.image ?? player.image else { return }
          player.frames = .ahead(ready + [(index, frame)], next: next, asked: asked - 1)
          self.arrived(key, player)
        }
      }
    }
    player.frames = .ahead(ready, next: next, asked: asked)
  }

  private func arrived(_ key: String, _ player: EmojiPlayer) {
    let first = player.image == nil
    guard player.playing || first, player.advance(to: runtime.now()) else { return schedule() }
    fill(key, player)
    if first {
      for place in places.values where place.sides[key] != nil { place.view?.emojiArrived() }
    } else {
      moved([key])
    }
    schedule()
  }

  // Drops the frames nobody sees, the longest unseen first, until there is
  // room; false when those in sight leave none.
  private func makeRoom(for bytes: Int) -> Bool {
    var total = self.bytes + bytes
    for player in players.values.filter({ !$0.playing && $0.bytes > 0 }).sorted(by: { $0.lastSeen < $1.lastSeen }) {
      if total <= EmojiLimits.all { break }
      total -= player.bytes
      player.drop()
    }
    return total <= EmojiLimits.all
  }

  // The system is short of memory: no frames are kept, and those in sight
  // go on a few frames ahead until those too are dropped.
  func easeMemory() {
    for (key, player) in players {
      player.drop()
      guard let side = largest(key) else { continue }
      player.side = side
      player.frames = .ahead([], next: 0, asked: 0)
      fill(key, player)
    }
  }

  // Frames go once nobody has seen them for a while, and the whole file
  // once no paragraph shows it either.
  private func tidySoon() {
    if tidying { return }
    tidying = true
    runtime.after(EmojiLimits.idle) { [weak self] in
      guard let self = self else { return }
      self.tidying = false
      let now = self.runtime.now()
      var waiting = false
      for (key, player) in self.players where !player.playing {
        let held = self.places.values.contains { $0.sides[key] != nil }
        if now - player.lastSeen < EmojiLimits.idle {
          waiting = true
        } else if held {
          player.drop()
        } else {
          self.players[key] = nil
        }
      }
      if waiting { self.tidySoon() }
    }
  }

  // MARK: The clock

  private func schedule() {
    let now = runtime.now()
    let dues = players.values.compactMap { player -> Int? in
      guard player.playing else { return nil }
      switch player.frames {
      case .none, .loading: return nil
      case .ahead(let ready, _, _) where ready.isEmpty: return nil
      case .kept, .ahead: return player.due
      }
    }
    guard let due = dues.min() else {
      ticking = nil
      return
    }
    let tick = EmojiClock.tick(for: due, after: now)
    if tick == ticking { return }
    ticking = tick
    runtime.after(tick - now) { [weak self] in
      guard let self = self, self.ticking == tick else { return }
      self.ticking = nil
      self.tick()
    }
  }

  private func tick() {
    let now = runtime.now()
    var keys = Set<String>()
    for (key, player) in players where player.playing && player.advance(to: now) {
      keys.insert(key)
      fill(key, player)
    }
    if !keys.isEmpty { moved(keys) }
    schedule()
  }

  // Each paragraph in sight is told once, whatever changed in it.
  private func moved(_ keys: Set<String>) {
    for place in places.values where place.seen {
      let here = keys.filter { place.sides[$0] != nil }
      if !here.isEmpty { place.view?.emojiMoved(here) }
    }
  }
}
