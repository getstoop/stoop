import UIKit

// The custom emoji a view can draw, decoded, by the key JS gave each
// (api/emojiImages loads them and says when to forget them). Used on the
// main thread only.
final class EmojiImages {
  static let shared = EmojiImages()
  // Posted with the key as its object: whoever draws it draws again.
  static let arrived = Notification.Name("StoopEmojiImageArrived")

  private var images: [String: UIImage] = [:]

  func image(_ key: String) -> UIImage? { images[key] }

  // Kept square, the image fitted inside, as the attachment stretches
  // what it draws over its bounds.
  func keep(_ image: UIImage, for key: String) {
    let side = max(image.size.width, image.size.height)
    let format = UIGraphicsImageRendererFormat()
    format.scale = image.scale
    images[key] = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { _ in
      image.draw(in: EmojiBox.fit(image.size, side: side))
    }
    NotificationCenter.default.post(name: EmojiImages.arrived, object: key)
  }

  func forget() {
    images = [:]
  }
}

// A custom emoji among words: its square, centred on the line of the font
// beside it, and its image once it is kept. A subclass rather than an
// image set on it, so a line laid out before the image came needs only
// drawing again. An animated one that plays is drawn by the view over
// its place, which is left empty.
final class EmojiAttachment: NSTextAttachment {
  // What it reads as, ":name:".
  let name: String
  // Its bottom edge over the words' baseline (EmojiBox).
  let bottom: CGFloat
  let moving: String?
  private let key: String?

  // `raised` is the words' baseline offset. The attachment is raised by it
  // itself and takes no such attribute, which TextKit would leave out as
  // it fits the line to the attachment, moving the words up.
  init(name: String, side: CGFloat, key: String?, moving: String? = nil, font: UIFont, raised: CGFloat) {
    self.name = name
    self.key = key
    self.moving = moving
    bottom = EmojiBox.bottom(side: side, ascender: font.ascender, descender: font.descender)
    super.init(data: nil, ofType: nil)
    bounds = CGRect(x: 0, y: raised + bottom, width: side, height: side)
  }

  required init?(coder: NSCoder) { nil }

  override func image(forBounds bounds: CGRect, textContainer: NSTextContainer?, characterIndex: Int) -> UIImage? {
    if let moving = moving, MovingEmoji.shared.image(moving) != nil { return UIImage() }
    return key.flatMap(EmojiImages.shared.image) ?? UIImage()
  }
}
