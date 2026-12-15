import CoreGraphics

// Where a custom emoji goes: a square centred on its line, the image
// inside it whole and in its own shape.
enum EmojiBox {
  // The square's bottom edge over the baseline, up being positive, with
  // the font's descender negative as UIKit gives it.
  static func bottom(side: CGFloat, ascender: CGFloat, descender: CGFloat) -> CGFloat {
    (ascender + descender - side) / 2
  }

  static func fit(_ size: CGSize, side: CGFloat) -> CGRect {
    let scale = side / max(size.width, size.height)
    let width = size.width * scale
    let height = size.height * scale
    let left = (side - width) / 2
    let top = (side - height) / 2
    return CGRect(x: left, y: top, width: width, height: height)
  }
}
