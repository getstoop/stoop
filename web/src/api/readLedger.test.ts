import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOLD_MS, type Place, readLedger } from "./readLedger";

const SPACE: Place = { spaceId: "s1", channelId: "c1" };
const CONVERSATION: Place = { spaceId: "", channelId: "d1" };
const THREAD: Place = { spaceId: "s1", channelId: "c1", rootId: "r1" };

// A read whose answer the test gives.
function request() {
  let settle: (took: boolean) => void = () => {};
  const promise = new Promise<void>((resolve, reject) => {
    settle = (took) => (took ? resolve() : reject(new Error("offline")));
  });
  return { promise, settle };
}

describe("the ledger of arrivals shown read", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const ledger = () => {
    const corrected: Place[] = [];
    const ledger = readLedger<string>((place) => corrected.push(place));
    return { ledger, corrected };
  };

  for (const [what, place] of [
    ["a space channel", SPACE],
    ["a conversation", CONVERSATION],
    ["a thread line", THREAD],
  ] as const) {
    describe(`in ${what}`, () => {
      it("is met by a confirmation reaching the arrival", () => {
        const { ledger: l, corrected } = ledger();
        l.shownRead("qc", place, "m5");
        l.confirmed(place, "m5");
        vi.advanceTimersByTime(HOLD_MS * 2);
        expect(corrected).toEqual([]);
      });

      it("is not met by an earlier read's confirmation", () => {
        const { ledger: l, corrected } = ledger();
        l.shownRead("qc", place, "m5");
        l.shownRead("qc", place, "m6");
        l.confirmed(place, "m5");
        expect(l.holds(place.channelId)).toBe(true);
        vi.advanceTimersByTime(HOLD_MS);
        expect(corrected).toEqual([place]);
      });

      it("asks the server when the limit passes unmet", () => {
        const { ledger: l, corrected } = ledger();
        l.shownRead("qc", place, "m5");
        vi.advanceTimersByTime(HOLD_MS - 1);
        expect(corrected).toEqual([]);
        vi.advanceTimersByTime(1);
        expect(corrected).toEqual([place]);
        // Once: the expectation is gone with its correction.
        expect(l.holds(place.channelId)).toBe(false);
        vi.advanceTimersByTime(HOLD_MS * 2);
        expect(corrected).toHaveLength(1);
      });

      // The reader scrolled up, or the view closed, before the read went.
      it("asks the server at once when the reader leaves first", () => {
        const { ledger: l, corrected } = ledger();
        l.shownRead("qc", place, "m5");
        l.left(place);
        expect(corrected).toEqual([place]);
      });

      // A tall arrival takes the list off its end with the read on its
      // way: leaving after a read covering it went out waits for that read.
      it("waits for a read out when the reader leaves after it", async () => {
        const { ledger: l, corrected } = ledger();
        l.shownRead("qc", place, "m5");
        const read = request();
        l.sending(place, "m5", read.promise).catch(() => {});
        l.left(place);
        vi.advanceTimersByTime(HOLD_MS);
        expect(corrected, "nothing while the read is out").toEqual([]);
        read.settle(false);
        await vi.advanceTimersByTimeAsync(0);
        expect(corrected, "set right once it answered").toEqual([place]);
      });

      it("asks the server when the read covering it stops trying", () => {
        const { ledger: l, corrected } = ledger();
        l.shownRead("qc", place, "m5");
        l.gaveUp(place, "m4");
        expect(corrected, "an older read is not the one").toEqual([]);
        l.gaveUp(place, "m5");
        expect(corrected).toEqual([place]);
      });

      it("asks the server when the place's read is refused for good", () => {
        const { ledger: l, corrected } = ledger();
        l.shownRead("qc", place, "m5");
        l.refused(place);
        expect(corrected).toEqual([place]);
      });

      // An answer worked out before a read that is out would show the
      // arrival unread for a moment: the correction waits for the read,
      // an earlier one's included.
      it("applies nothing while a read for the place is out", async () => {
        const { ledger: l, corrected } = ledger();
        const earlier = request();
        l.sending(place, "m4", earlier.promise).catch(() => {});
        l.shownRead("qc", place, "m5");
        vi.advanceTimersByTime(HOLD_MS);
        expect(corrected).toEqual([]);
        earlier.settle(true);
        await vi.advanceTimersByTimeAsync(0);
        expect(corrected).toEqual([place]);
      });

      it("is met by a confirmation while its read is out", async () => {
        const { ledger: l, corrected } = ledger();
        l.shownRead("qc", place, "m5");
        const read = request();
        l.sending(place, "m5", read.promise).catch(() => {});
        l.confirmed(place, "m5");
        read.settle(true);
        await vi.advanceTimersByTimeAsync(HOLD_MS * 2);
        expect(corrected).toEqual([]);
      });
    });
  }

  // The reader's own reply: the server's read for it comes before it.
  it("expects nothing for an arrival a confirmation already covers", () => {
    const { ledger: l, corrected } = ledger();
    l.confirmed(THREAD, "m7");
    l.shownRead("qc", THREAD, "m7");
    expect(l.holds(THREAD.channelId)).toBe(false);
    vi.advanceTimersByTime(HOLD_MS);
    expect(corrected).toEqual([]);
  });

  it("keeps each place apart", () => {
    const { ledger: l, corrected } = ledger();
    l.shownRead("qc", SPACE, "m5");
    l.shownRead("qc", THREAD, "m6");
    l.left(THREAD);
    expect(corrected).toEqual([THREAD]);
    l.confirmed(SPACE, "m5");
    vi.advanceTimersByTime(HOLD_MS);
    expect(corrected).toEqual([THREAD]);
  });

  // A conversation's count holds while its timeline or any thread in it
  // has something expected.
  it("holds a channel while its timeline or a thread in it expects", () => {
    const { ledger: l } = ledger();
    const thread = { ...CONVERSATION, rootId: "r1" };
    expect(l.holds("d1")).toBe(false);
    l.shownRead("qc", thread, "m5");
    expect(l.holds("d1")).toBe(true);
    l.confirmed(thread, "m5");
    expect(l.holds("d1")).toBe(false);
  });

  it("gives the correction what was recorded with the arrival", () => {
    const seen: string[] = [];
    const l = readLedger<string>((_place, context) => seen.push(context));
    l.shownRead("the client", SPACE, "m5");
    l.left(SPACE);
    expect(seen).toEqual(["the client"]);
  });
});
