import { describe, expect, it } from "vitest";
import { newLineFrom } from "./newLine";

const at = (markerId: string, away = false, channelId = "lounge") => ({
  channelId,
  markerId,
  away,
});

describe("newLineFrom", () => {
  it("stays where the marker was as the page reads the channel", () => {
    const line = newLineFrom(null, at("05"));
    expect(line.afterId).toBe("05");
    expect(newLineFrom(line, at("09"))).toBe(line);
  });

  it("starts over in another channel", () => {
    const line = newLineFrom(null, at("05"));
    const other = newLineFrom(line, at("02", false, "general"));
    expect(other.afterId).toBe("02");
    expect(other.opening).not.toBe(line.opening);
  });

  it("is a new opening once the timeline comes back, from the marker then", () => {
    const line = newLineFrom(null, at("05"));
    const gone = newLineFrom(line, at("07", true));
    expect(newLineFrom(gone, at("07", true))).toBe(gone);
    // Read elsewhere meanwhile.
    const moved = newLineFrom(gone, at("08", true));
    const back = newLineFrom(moved, at("08"));
    expect(back.afterId).toBe("08");
    expect(back.opening).not.toBe(line.opening);
    expect(newLineFrom(back, at("09"))).toBe(back);
  });

  it("is a new opening even when the marker never moved", () => {
    const line = newLineFrom(null, at("05"));
    const back = newLineFrom(newLineFrom(line, at("05", true)), at("05"));
    expect(back.opening).not.toBe(line.opening);
  });
});
