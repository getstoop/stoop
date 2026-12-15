import XCTest
@testable import StoopEditor

// Where a custom emoji goes in its line and its image in it, the same
// cases as Android's EmojiTests.
final class EmojiBoxTests: XCTestCase {
  func testImageIsFittedWholeInItsOwnShape() {
    XCTAssertEqual(EmojiBox.fit(CGSize(width: 64, height: 64), side: 20), CGRect(x: 0, y: 0, width: 20, height: 20))
    XCTAssertEqual(EmojiBox.fit(CGSize(width: 128, height: 32), side: 20), CGRect(x: 0, y: 7.5, width: 20, height: 5))
    XCTAssertEqual(EmojiBox.fit(CGSize(width: 32, height: 128), side: 20), CGRect(x: 7.5, y: 0, width: 5, height: 20))
  }

  func testSquareIsCentredOnItsLine() {
    let bottom = EmojiBox.bottom(side: 20, ascender: 14, descender: -4)
    XCTAssertEqual(bottom, -5)
    XCTAssertEqual(bottom + 20 - 14, -4 - bottom, "as far over the font's line as under it")
  }
}
