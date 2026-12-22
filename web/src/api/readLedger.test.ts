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
        const { ledger: book, corrected } = ledger();
        book.shownRead("qc", place, "m5");
        book.confirmed(place, "m5");
        vi.advanceTimersByTime(HOLD_MS * 2);
        expect(corrected).toEqual([]);
      });

      it("is not met by an earlier read's confirmation", () => {
        const { ledger: book, corrected } = ledger();
        book.shownRead("qc", place, "m5");
        book.shownRead("qc", place, "m6");
        book.confirmed(place, "m5");
        expect(book.holds(place.channelId)).toBe(true);
        vi.advanceTimersByTime(HOLD_MS);
        expect(corrected).toEqual([place]);
      });

      it("asks the server when the limit passes unmet", () => {
        const { ledger: book, corrected } = ledger();
        book.shownRead("qc", place, "m5");
        vi.advanceTimersByTime(HOLD_MS - 1);
        expect(corrected).toEqual([]);
        vi.advanceTimersByTime(1);
        expect(corrected).toEqual([place]);
        // Once: the expectation is gone with its correction.
        expect(book.holds(place.channelId)).toBe(false);
        vi.advanceTimersByTime(HOLD_MS * 2);
        expect(corrected).toHaveLength(1);
      });

      // The reader scrolled up, or the view closed, before the read went.
      it("asks the server at once when the reader leaves first", () => {
        const { ledger: book, corrected } = ledger();
        book.shownRead("qc", place, "m5");
        book.left(place);
        expect(corrected).toEqual([place]);
      });

      // A tall arrival takes the list off its end with the read on its
      // way: leaving after a read covering it went out waits for that read.
      it("waits for a read out when the reader leaves after it", async () => {
        const { ledger: book, corrected } = ledger();
        book.shownRead("qc", place, "m5");
        const read = request();
        book.sending(place, "m5", read.promise).catch(() => {});
        book.left(place);
        vi.advanceTimersByTime(HOLD_MS);
        expect(corrected, "nothing while the read is out").toEqual([]);
        read.settle(false);
        await vi.advanceTimersByTimeAsync(0);
        expect(corrected, "set right once it answered").toEqual([place]);
      });

      it("asks the server when the read covering it stops trying", () => {
        const { ledger: book, corrected } = ledger();
        book.shownRead("qc", place, "m5");
        book.gaveUp(place, "m4");
        expect(corrected, "an older read is not the one").toEqual([]);
        book.gaveUp(place, "m5");
        expect(corrected).toEqual([place]);
      });

      it("asks the server when the place's read is refused for good", () => {
        const { ledger: book, corrected } = ledger();
        book.shownRead("qc", place, "m5");
        book.refused(place);
        expect(corrected).toEqual([place]);
      });

      // An answer worked out before a read that is out would show the
      // arrival unread for a moment: the correction waits for the read,
      // an earlier one's included.
      it("applies nothing while a read for the place is out", async () => {
        const { ledger: book, corrected } = ledger();
        const earlier = request();
        book.sending(place, "m4", earlier.promise).catch(() => {});
        book.shownRead("qc", place, "m5");
        vi.advanceTimersByTime(HOLD_MS);
        expect(corrected).toEqual([]);
        earlier.settle(true);
        await vi.advanceTimersByTimeAsync(0);
        expect(corrected).toEqual([place]);
      });

      it("is met by a confirmation while its read is out", async () => {
        const { ledger: book, corrected } = ledger();
        book.shownRead("qc", place, "m5");
        const read = request();
        book.sending(place, "m5", read.promise).catch(() => {});
        book.confirmed(place, "m5");
        read.settle(true);
        await vi.advanceTimersByTimeAsync(HOLD_MS * 2);
        expect(corrected).toEqual([]);
      });
    });
  }

  // The reader's own reply: the server's read for it comes before it.
  it("expects nothing for an arrival a confirmation already covers", () => {
    const { ledger: book, corrected } = ledger();
    book.confirmed(THREAD, "m7");
    book.shownRead("qc", THREAD, "m7");
    expect(book.holds(THREAD.channelId)).toBe(false);
    vi.advanceTimersByTime(HOLD_MS);
    expect(corrected).toEqual([]);
  });

  it("keeps each place apart", () => {
    const { ledger: book, corrected } = ledger();
    book.shownRead("qc", SPACE, "m5");
    book.shownRead("qc", THREAD, "m6");
    book.left(THREAD);
    expect(corrected).toEqual([THREAD]);
    book.confirmed(SPACE, "m5");
    vi.advanceTimersByTime(HOLD_MS);
    expect(corrected).toEqual([THREAD]);
  });

  // A conversation's count holds while its timeline or any thread in it
  // has something expected.
  it("holds a channel while its timeline or a thread in it expects", () => {
    const { ledger: book } = ledger();
    const thread = { ...CONVERSATION, rootId: "r1" };
    expect(book.holds("d1")).toBe(false);
    book.shownRead("qc", thread, "m5");
    expect(book.holds("d1")).toBe(true);
    book.confirmed(thread, "m5");
    expect(book.holds("d1")).toBe(false);
  });

  it("gives the correction what was recorded with the arrival", () => {
    const seen: string[] = [];
    const book = readLedger<string>((_place, context) => seen.push(context));
    book.shownRead("the client", SPACE, "m5");
    book.left(SPACE);
    expect(seen).toEqual(["the client"]);
  });
});
