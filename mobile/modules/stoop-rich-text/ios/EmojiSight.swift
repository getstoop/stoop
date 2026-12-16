import UIKit

// Which of the paragraphs with animated emoji are in sight: a list keeps
// many more mounted than it shows. Looked at when a list they are in
// scrolls or changes size, ten times a second at most. One whose screen is
// behind another has no window.
final class EmojiSight: NSObject {
  static let shared = EmojiSight()

  private let rows = NSHashTable<RichTextView>.weakObjects()
  private let lists = NSMapTable<UIScrollView, NSArray>.weakToStrongObjects()
  private var inBackground = false
  private var looking = false

  private override init() {
    super.init()
    let center = NotificationCenter.default
    center.addObserver(self, selector: #selector(left), name: UIApplication.didEnterBackgroundNotification, object: nil)
    center.addObserver(self, selector: #selector(back), name: UIApplication.willEnterForegroundNotification, object: nil)
    center.addObserver(self, selector: #selector(shortOfMemory), name: UIApplication.didReceiveMemoryWarningNotification, object: nil)
  }

  func watch(_ row: RichTextView) {
    rows.add(row)
    var above = row.superview
    while let view = above, !(view is UIScrollView) { above = view.superview }
    if let list = above as? UIScrollView, lists.object(forKey: list) == nil {
      lists.setObject(
        [
          list.observe(\.contentOffset) { [weak self] _, _ in self?.lookSoon() },
          list.observe(\.contentSize) { [weak self] _, _ in self?.lookSoon() },
        ], forKey: list)
    }
    lookSoon()
  }

  func unwatch(_ row: RichTextView) {
    rows.remove(row)
    MovingEmoji.shared.see(row, false)
  }

  private func lookSoon() {
    if looking { return }
    looking = true
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
      self.looking = false
      self.look()
    }
  }

  private func look() {
    for row in rows.allObjects {
      let seen = !inBackground && row.window.map { $0.bounds.intersects(row.convert(row.bounds, to: $0)) } ?? false
      MovingEmoji.shared.see(row, seen)
    }
  }

  @objc private func left() {
    inBackground = true
    look()
  }

  @objc private func back() {
    inBackground = false
    look()
  }

  @objc private func shortOfMemory() {
    MovingEmoji.shared.easeMemory()
  }
}
