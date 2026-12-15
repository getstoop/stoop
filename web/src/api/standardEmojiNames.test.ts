import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SHORTCODES } from "../core/shortcodes";

// The server refuses a custom emoji named like a standard one, and reads
// the names from internal/chat/standard_emoji_names.txt: every shortcode
// a custom name could also be (2-32 of a-z, 0-9 and _), sorted. Write it
// again after changing the shortcodes:
//   STOOP_WRITE_EMOJI_NAMES=1 pnpm vitest run src/api/standardEmojiNames.test.ts
const FILE = new URL(
  "../../../internal/chat/standard_emoji_names.txt",
  import.meta.url,
);

const names = [
  ...new Set(
    SHORTCODES.map((s) => s.code).filter((code) =>
      /^[a-z0-9_]{2,32}$/.test(code),
    ),
  ),
].sort();
const want = `${names.join("\n")}\n`;

describe("standard emoji names", () => {
  it("are the server's copy of the shortcodes", () => {
    if (process.env.STOOP_WRITE_EMOJI_NAMES) writeFileSync(FILE, want);
    expect(readFileSync(FILE, "utf8")).toBe(want);
  });
});
