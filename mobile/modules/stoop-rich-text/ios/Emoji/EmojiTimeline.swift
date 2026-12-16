// Which of an animated emoji's frames shows when, in milliseconds. It goes
// by the clock's time, not by when it began: every copy is in step, GIFs
// of the same pace change together, and one that was off screen comes
// back where it would have been.
struct EmojiTimeline {
  // When each frame ends, from the first one's start.
  private let ends: [Int]

  init(delays: [Int]) {
    var total = 0
    ends = delays.map { delay in
      // As browsers do: a delay this short asks for the default.
      total += delay <= 10 ? 100 : delay
      return total
    }
  }

  var count: Int { ends.count }

  func delay(_ index: Int) -> Int { index == 0 ? ends[0] : ends[index] - ends[index - 1] }

  // The frame at a time, and when the next one's turn comes.
  func frame(at now: Int) -> (index: Int, until: Int) {
    let total = ends[ends.count - 1]
    let into = now % total
    var low = 0
    var high = ends.count - 1
    while low < high {
      let middle = (low + high) / 2
      if ends[middle] > into { high = middle } else { low = middle + 1 }
    }
    return (low, now - into + ends[low])
  }
}
