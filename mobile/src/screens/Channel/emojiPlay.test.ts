import { describe, expect, it } from "vitest";
import { EmojiPlayQueue } from "./emojiPlay";

// After the queue's microtask.
const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// Rows of four: `row:N` holds `porch_N`, `stoop_N`, `lamp_N` (animated)
// and `mat_N` (still).
function grid(queue: EmojiPlayQueue, rows: number) {
  const forget = new Map<string, () => void>();
  for (let row = 0; row < rows; row += 1) {
    for (const name of ["porch", "stoop", "lamp"]) {
      forget.set(`${name}_${row}`, queue.track(`${name}_${row}`, `row:${row}`, `${name}_${row}`, true));
    }
    forget.set(`mat_${row}`, queue.track(`mat_${row}`, `row:${row}`, `mat_${row}`, false));
  }
  return forget;
}

function answerRow(queue: EmojiPlayQueue, row: number) {
  for (const name of ["porch", "stoop", "lamp", "mat"]) queue.answered(`${name}_${row}`);
}

const modes = (queue: EmojiPlayQueue, row: number) =>
  ["porch", "stoop", "lamp", "mat"].map((name) => queue.mode(`${name}_${row}`));

describe("the reaction picker's play queue", () => {
  it("waits for every still on screen, then loads three animations at a time", async () => {
    const queue = new EmojiPlayQueue();
    grid(queue, 3);
    queue.show(["row:0", "row:1"]);
    answerRow(queue, 0);
    queue.answered("porch_1");
    queue.answered("stoop_1");
    queue.answered("lamp_1");
    await settled();
    expect(modes(queue, 0)).toEqual(["still", "still", "still", "still"]);

    // The last still on screen fails: an answer all the same. Row 2's,
    // off screen, are not waited for.
    queue.answered("mat_1");
    await settled();
    expect(modes(queue, 0)).toEqual(["playing", "playing", "playing", "still"]);
    expect(modes(queue, 1)).toEqual(["still", "still", "still", "still"]);

    queue.played("porch_0", true);
    await settled();
    expect(modes(queue, 1)).toEqual(["playing", "still", "still", "still"]);
  });

  it("keeps a failed animation's still and does not ask again", async () => {
    const queue = new EmojiPlayQueue();
    grid(queue, 1);
    queue.show(["row:0"]);
    answerRow(queue, 0);
    await settled();
    queue.played("porch_0", false);
    await settled();
    expect(queue.mode("porch_0")).toBe("still");
    queue.show([]);
    queue.show(["row:0"]);
    await settled();
    expect(queue.mode("porch_0")).toBe("still");
  });

  it("starts an emoji played elsewhere with its still, in its turn", async () => {
    const queue = new EmojiPlayQueue();
    const forget = grid(queue, 1);
    queue.show(["row:0", "row:9"]);
    answerRow(queue, 0);
    await settled();
    queue.played("porch_0", true);
    await settled();
    expect(queue.mode("porch_0")).toBe("playing");
    // Its row unmounts, and it mounts again beside a still not yet in.
    for (const done of forget.values()) done();
    queue.track("again", "row:9", "porch_0", true);
    queue.track("rug", "row:9", "rug_9", false);
    queue.answered("again");
    await settled();
    expect(queue.mode("again")).toBe("still");
    queue.answered("rug");
    await settled();
    expect(queue.mode("again")).toBe("playing");
  });

  it("asks for a failed animation in no other cell", async () => {
    const queue = new EmojiPlayQueue();
    grid(queue, 1);
    queue.track("again", "row:1", "porch_0", true);
    queue.show(["row:0"]);
    answerRow(queue, 0);
    queue.answered("again");
    await settled();
    queue.played("porch_0", false);
    queue.played("stoop_0", true);
    queue.played("lamp_0", true);
    queue.show(["row:0", "row:1"]);
    await settled();
    expect(queue.mode("again")).toBe("still");
  });

  it("pauses what leaves the screen and skips what left before its turn", async () => {
    const queue = new EmojiPlayQueue();
    grid(queue, 2);
    queue.show(["row:0", "row:1"]);
    answerRow(queue, 0);
    answerRow(queue, 1);
    await settled();
    queue.played("porch_0", true);
    queue.show(["row:0"]);
    await settled();
    expect(queue.mode("porch_0")).toBe("playing");
    queue.show(["row:1"]);
    await settled();
    expect(queue.mode("porch_0")).toBe("paused");
    // Row 1's turn came while it was on screen again.
    expect(modes(queue, 1)).toEqual(["playing", "still", "still", "still"]);
    queue.show([]);
    queue.played("stoop_0", true);
    queue.played("lamp_0", true);
    await settled();
    expect(modes(queue, 1)).toEqual(["paused", "still", "still", "still"]);
  });

  it("gives back the place of a cell forgotten while it loads", async () => {
    const queue = new EmojiPlayQueue();
    const forget = grid(queue, 2);
    queue.show(["row:0", "row:1"]);
    answerRow(queue, 0);
    answerRow(queue, 1);
    await settled();
    forget.get("porch_0")?.();
    await settled();
    expect(modes(queue, 1)).toEqual(["playing", "still", "still", "still"]);
  });

  it("starts nothing for a grid taken away in one commit", async () => {
    const queue = new EmojiPlayQueue();
    const forget = grid(queue, 2);
    queue.show(["row:0", "row:1"]);
    answerRow(queue, 0);
    answerRow(queue, 1);
    await settled();
    let told = 0;
    queue.subscribe(() => {
      told += 1;
    });
    for (const done of forget.values()) done();
    await settled();
    expect(told).toBe(0);
  });
});
