import UIKit

// expo-image's animated image (SDWebImage's SDAnimatedImage, which this
// module doesn't import) still holds its file, which is all that is taken
// from it: its own frames are never asked for, as it keeps every one.
@objc private protocol HoldsFile {
  var animatedImageData: Data? { get }
}

extension EmojiGif {
  convenience init?(_ image: UIImage) {
    guard let data = (image as AnyObject).animatedImageData ?? nil else { return nil }
    self.init(data)
  }
}
