import Foundation
import ImageIO

// An animated emoji's GIF, decoded by ImageIO.
final class EmojiGif: EmojiFile {
  let timeline: EmojiTimeline
  let size: CGSize
  private let source: CGImageSource

  // Nil for anything but an animation that can be drawn.
  init?(_ data: Data) {
    // Frames are held decoded here (EmojiPlayer), so not by ImageIO too.
    let options = [kCGImageSourceShouldCache: false] as CFDictionary
    guard let source = CGImageSourceCreateWithData(data as CFData, options),
      let first = CGImageSourceCreateImageAtIndex(source, 0, options)
    else { return nil }
    let count = CGImageSourceGetCount(source)
    guard count > 1 else { return nil }
    self.source = source
    size = CGSize(width: first.width, height: first.height)
    timeline = EmojiTimeline(delays: (0..<count).map { index in
      let frame = CGImageSourceCopyPropertiesAtIndex(source, index, nil) as? [CFString: Any]
      let gif = frame?[kCGImagePropertyGIFDictionary] as? [CFString: Any]
      let seconds = gif?[kCGImagePropertyGIFUnclampedDelayTime] as? Double ?? 0
      return Int((seconds * 1000).rounded())
    })
  }

  func frame(_ index: Int, side: Int) -> CGImage? {
    let (width, height) = pixels(side: side)
    guard
      let frame = CGImageSourceCreateImageAtIndex(source, index, [kCGImageSourceShouldCache: false] as CFDictionary),
      let canvas = CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
    else { return nil }
    canvas.interpolationQuality = .high
    canvas.draw(frame, in: CGRect(x: 0, y: 0, width: width, height: height))
    return canvas.makeImage()
  }
}
