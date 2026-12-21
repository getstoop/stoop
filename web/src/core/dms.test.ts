import { describe, expect, it } from "vitest";
import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import type { DirectMessage } from "../gen/stoop/chat/v1/chat_pb";
import type { MessageAuthor } from "../gen/stoop/chat/v1/message_pb";
import {
  dmClosedNotice,
  dmClosedOther,
  dmFaces,
  dmIsGroup,
  dmIsNotes,
  dmMatches,
  dmMembers,
  dmOther,
  dmPeople,
  dmPreview,
  dmRowPreview,
  dmTime,
  dmTitle,
  dmUnreadCount,
  dmUnreadTotal,
} from "./dms";

const author = (
  id: string,
  username: string,
  displayName = "",
): MessageAuthor => ({ id, username, displayName }) as MessageAuthor;

const channel = (id: string, lastMessageId = ""): Channel =>
  ({ id, lastMessageId, lastReadMessageId: "", unreadCount: 0 }) as Channel;

const unreadChannel = (id: string, unreadCount: number, muted = false) =>
  ({
    id,
    lastMessageId: "",
    lastReadMessageId: "",
    unreadCount,
    muted,
  }) as Channel;

const dm = (c: Channel, participants: MessageAuthor[] = []): DirectMessage =>
  ({ channel: c, participants }) as unknown as DirectMessage;

// More than two people is a group; membership never changes, so the count
// is the whole test.
const groupDm = dm;

const casey = author("u1", "casey", "Casey");
const ada = author("u2", "ada", "Ada W.");
const bea = author("u3", "bea");

describe("dmOther", () => {
  it("is the participant who isn't me", () => {
    expect(dmOther(dm(channel("d1"), [casey, ada]), "u1")).toBe(ada);
    expect(dmOther(dm(channel("d1"), [ada, casey]), "u1")).toBe(ada);
  });

  // A note to self has only me in it; showing my own name beats showing
  // nothing.
  it("falls back to me when I am the only participant", () => {
    expect(dmOther(dm(channel("d1"), [casey]), "u1")).toBe(casey);
  });

  it("takes the first participant when I am not known yet", () => {
    expect(dmOther(dm(channel("d1"), [casey, ada]), undefined)).toBe(casey);
  });

  it("is undefined when there are no participants", () => {
    expect(dmOther(dm(channel("d1")), "u1")).toBeUndefined();
  });
});

describe("dmClosedOther", () => {
  const gone = { ...author("u2", "bea"), deleted: true } as MessageAuthor;
  it("is the other person in a 1:1 when they deleted their account", () => {
    expect(
      dmClosedOther(dm(channel("c"), [author("me", "ada"), gone]), "me"),
    ).toBe(gone);
  });
  it("is the other person in a 1:1 when their account is deactivated", () => {
    const off = { ...author("u2", "bea"), deactivated: true } as MessageAuthor;
    expect(
      dmClosedOther(dm(channel("c"), [author("me", "ada"), off]), "me"),
    ).toBe(off);
  });
  it("is nobody while they are still here", () => {
    const d = dm(channel("c"), [author("me", "ada"), author("u2", "bea")]);
    expect(dmClosedOther(d, "me")).toBeUndefined();
  });
  it("is nobody in a group, even with a deleted or deactivated member", () => {
    const off = { ...author("u3", "cy"), deactivated: true } as MessageAuthor;
    const d = dm(channel("c"), [author("me", "ada"), gone, off]);
    expect(dmClosedOther(d, "me")).toBeUndefined();
  });
  it("is nobody in my own notes or before the list loads", () => {
    expect(
      dmClosedOther(dm(channel("c"), [author("me", "ada")]), "me"),
    ).toBeUndefined();
    expect(dmClosedOther(undefined, "me")).toBeUndefined();
  });
});

describe("dmMembers", () => {
  const off = { ...author("u3", "cy"), deactivated: true } as MessageAuthor;
  const d = dm(channel("c"), [author("me", "ada"), author("u2", "bea"), off]);
  it("lists every participant", () => {
    expect(dmMembers(d).map((m) => m.userId)).toEqual(["me", "u2", "u3"]);
  });
  it("leaves a deactivated participant out when addressing", () => {
    expect(dmMembers(d, true).map((m) => m.userId)).toEqual(["me", "u2"]);
  });
});

describe("dmClosedNotice", () => {
  it("says the account was deleted", () => {
    const gone = {
      ...author("u2", "bea", "Bea"),
      deleted: true,
    } as MessageAuthor;
    expect(dmClosedNotice(gone)).toEqual({
      why: "Bea deleted their account.",
      rest: "You can still read this conversation.",
    });
  });
  it("says the account is deactivated", () => {
    const off = {
      ...author("u2", "bea", "Bea"),
      deactivated: true,
    } as MessageAuthor;
    expect(dmClosedNotice(off)).toEqual({
      why: "Bea's account is deactivated.",
      rest: "You can still read this conversation.",
    });
  });
});

describe("dmTitle", () => {
  it("prefers the other person's display name", () => {
    expect(dmTitle(dm(channel("d1"), [casey, ada]), "u1")).toBe("Ada W.");
  });

  it("falls back to their username", () => {
    expect(dmTitle(dm(channel("d1"), [casey, bea]), "u1")).toBe("bea");
  });

  it("has a placeholder when there is nobody to name", () => {
    expect(dmTitle(dm(channel("d1")), "u1")).toBe("…");
  });
});

const dee = author("u4", "dee", "Dee");
const eli = author("u5", "eli", "Eli");

describe("my own notes", () => {
  const notes = dm(channel("n1"), [casey]);

  it("is the conversation with only me in it", () => {
    expect(dmIsNotes(notes)).toBe(true);
    expect(dmIsNotes(dm(channel("d1"), [casey, ada]))).toBe(false);
    expect(dmIsNotes(dm(channel("d1")))).toBe(false);
  });

  it("is titled with my name, marked as me", () => {
    expect(dmTitle(notes, "u1")).toBe("Casey (you)");
    expect(dmTitle(dm(channel("n1"), [bea]), "u3")).toBe("bea (you)");
  });

  it("shows my face", () => {
    expect(dmFaces(notes, "u1")).toEqual([casey]);
  });

  it("previews a note without saying it is mine", () => {
    const last = { preview: "buy milk", deleted: false, author: casey };
    expect(
      dmPreview({ ...notes, lastMessage: last } as DirectMessage, "u1"),
    ).toBe("buy milk");
  });
});

describe("dmTitle for a group", () => {
  const group = (...people: MessageAuthor[]) =>
    groupDm(channel("g1"), [casey, ...people]);

  it("names two people with an and", () => {
    expect(dmTitle(group(ada, bea), "u1")).toBe("Ada W. and bea");
  });

  it("names three", () => {
    expect(dmTitle(group(ada, bea, dee), "u1")).toBe("Ada W., bea and Dee");
  });

  it("counts the rest past three", () => {
    expect(dmTitle(group(ada, bea, dee, eli), "u1")).toBe(
      "Ada W., bea and 2 others",
    );
  });

  it("leaves a 1:1 alone", () => {
    expect(dmIsGroup(dm(channel("d1"), [casey, ada]))).toBe(false);
    expect(dmTitle(dm(channel("d1"), [casey, ada]), "u1")).toBe("Ada W.");
  });
});

describe("dmPeople", () => {
  it("names everyone in a group, past where the title stops counting", () => {
    expect(
      dmPeople(groupDm(channel("g1"), [casey, ada, bea, dee, eli]), "u1"),
    ).toBe("Ada W., bea, Dee, Eli");
  });

  it("is the title in a 1:1 and in notes", () => {
    expect(dmPeople(dm(channel("d1"), [casey, ada]), "u1")).toBe("Ada W.");
    expect(dmPeople(dm(channel("n1"), [casey]), "u1")).toBe("Casey (you)");
  });
});

describe("dmMatches", () => {
  const one = dm(channel("d1"), [casey, ada]);
  const group = groupDm(channel("g1"), [casey, ada, bea, dee]);
  const notes = dm(channel("n1"), [casey]);

  it("keeps everything while nothing is typed", () => {
    expect(dmMatches(one, "u1", "  ")).toBe(true);
  });

  it("finds a person by part of their name or handle, in any case", () => {
    expect(dmMatches(one, "u1", "ADA w")).toBe(true);
    expect(dmMatches(one, "u1", "@ad")).toBe(true);
    expect(dmMatches(one, "u1", "bea")).toBe(false);
  });

  it("finds a group by anyone in it", () => {
    expect(dmMatches(group, "u1", "dee")).toBe(true);
    expect(dmMatches(group, "u1", "eli")).toBe(false);
  });

  it("finds my notes by my own name, and nothing else by it", () => {
    expect(dmMatches(notes, "u1", "casey")).toBe(true);
    expect(dmMatches(one, "u1", "casey")).toBe(false);
    expect(dmMatches(group, "u1", "casey")).toBe(false);
  });
});

describe("dmFaces", () => {
  it("is the other person in a 1:1", () => {
    expect(dmFaces(dm(channel("d1"), [casey, ada]), "u1")).toEqual([ada]);
  });

  it("is the first two others in a group", () => {
    expect(
      dmFaces(groupDm(channel("g1"), [casey, ada, bea, dee]), "u1"),
    ).toEqual([ada, bea]);
  });

  it("has nobody to show in an empty conversation", () => {
    expect(dmFaces(dm(channel("d1")), "u1")).toEqual([]);
  });
});

// The rail pill must equal the sum of the row badges: they used to count
// different things — conversations in the feed, messages on the row — and
// disagreed in plain sight.
describe("dmUnreadCount", () => {
  // The server's count of the reader's unread items there, as it is: no
  // marker arithmetic, so a thread-only reply's item counts too.
  it("is the server's count, whatever the marker says", () => {
    const held = {
      ...unreadChannel("a", 3),
      lastMessageId: "05",
      lastReadMessageId: "05",
    };
    expect(dmUnreadCount(dm(held, [casey, ada]))).toBe(3);
    expect(
      dmUnreadCount(
        dm({ ...unreadChannel("b", 0), lastMessageId: "07" }, [casey, bea]),
      ),
    ).toBe(0);
  });

  it("is none while the conversation is muted", () => {
    expect(dmUnreadCount(dm(unreadChannel("a", 4, true), [casey, ada]))).toBe(
      0,
    );
  });
});

describe("dmUnreadTotal", () => {
  it("adds up the items, not the conversations", () => {
    expect(
      dmUnreadTotal([
        dm(unreadChannel("a", 4), [casey, ada]),
        dm(unreadChannel("b", 2), [casey, bea]),
      ]),
    ).toBe(6);
  });

  // A closed conversation has no row, so a count for it would point at
  // nothing that can be opened.
  it("skips a closed conversation until a message brings it back", () => {
    expect(
      dmUnreadTotal([
        { ...dm(unreadChannel("a", 4), [casey, ada]), closed: true },
        dm(unreadChannel("b", 2), [casey, bea]),
      ]),
    ).toBe(2);
  });

  it("skips a muted conversation, as its row skips the badge", () => {
    expect(
      dmUnreadTotal([
        dm(unreadChannel("a", 4), [casey, ada]),
        dm(unreadChannel("b", 9, true), [casey, bea]),
      ]),
    ).toBe(4);
  });

  it("is zero with nothing unread, and with nothing loaded", () => {
    expect(dmUnreadTotal([dm(unreadChannel("a", 0), [casey, ada])])).toBe(0);
    expect(dmUnreadTotal(undefined)).toBe(0);
  });
});

describe("dmPreview", () => {
  const said = (
    d: DirectMessage,
    from: MessageAuthor,
    preview: string,
    deleted = false,
  ): DirectMessage =>
    ({
      ...d,
      lastMessage: { author: from, preview, deleted },
    }) as unknown as DirectMessage;

  it("is the words alone from the other person in a 1:1", () => {
    expect(
      dmPreview(said(dm(channel("d1"), [casey, ada]), ada, "around?"), "u1"),
    ).toBe("around?");
  });

  it("says when it was you", () => {
    expect(
      dmPreview(said(dm(channel("d1"), [casey, ada]), casey, "thanks"), "u1"),
    ).toBe("You: thanks");
  });

  it("names who said it in a group", () => {
    expect(
      dmPreview(
        said(groupDm(channel("g1"), [casey, ada, bea]), bea, "snacks"),
        "u1",
      ),
    ).toBe("bea: snacks");
  });

  it("says a deleted message was deleted, whoever wrote it", () => {
    expect(
      dmPreview(said(dm(channel("d1"), [casey, ada]), casey, "", true), "u1"),
    ).toBe("Message deleted");
  });

  it("leaves a group's line unnamed when its sender isn't known", () => {
    const unknown = {
      id: "u9",
      username: "",
      displayName: "",
    } as MessageAuthor;
    expect(
      dmPreview(
        said(groupDm(channel("g1"), [casey, ada, bea]), unknown, "snacks"),
        "u1",
      ),
    ).toBe("snacks");
  });

  it("is empty with no message yet", () => {
    expect(dmPreview(dm(channel("d1"), [casey, ada]), "u1")).toBe("");
  });
});

describe("dmRowPreview", () => {
  it("holds the line in a conversation nobody has written in", () => {
    expect(dmRowPreview(dm(channel("d1"), [casey, ada]), "u1")).toBe(
      "No messages yet",
    );
  });

  it("holds it in empty notes too", () => {
    expect(dmRowPreview(dm(channel("n1"), [casey]), "u1")).toBe(
      "No messages yet",
    );
  });

  it("is the preview, prefix and all, once there is a message", () => {
    const last = { author: casey, preview: "thanks", deleted: false };
    expect(
      dmRowPreview(
        { ...dm(channel("d1"), [casey, ada]), lastMessage: last } as never,
        "u1",
      ),
    ).toBe("You: thanks");
  });

  it("keeps a deleted newest message apart from an empty conversation", () => {
    const last = { author: ada, preview: "", deleted: true };
    expect(
      dmRowPreview(
        { ...dm(channel("d1"), [casey, ada]), lastMessage: last } as never,
        "u1",
      ),
    ).toBe("Message deleted");
  });
});

describe("dmTime", () => {
  // Local time, and Intl output rather than English, as dates.test.ts.
  const at = (m: number, d: number, h = 12, y = 2026) =>
    new Date(y, m - 1, d, h, 0);
  const now = at(10, 30, 15); // a Friday afternoon

  it("is the time of day today", () => {
    const d = at(10, 30, 8);
    expect(dmTime(d, now)).toBe(
      d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }),
    );
  });

  it("is the weekday within the week", () => {
    for (const d of [at(10, 29), at(10, 24, 9)]) {
      expect(dmTime(d, now)).toBe(
        d.toLocaleDateString([], { weekday: "short" }),
      );
    }
  });

  // Counted in calendar days: the night the clocks went back (Oct 25,
  // 2026 in much of Europe; Nov 1 in the US) doesn't move the cutoff.
  it("counts days by the calendar, from the very start of a day", () => {
    const fromMonday = at(10, 24, 0);
    expect(dmTime(fromMonday, now)).toBe(
      fromMonday.toLocaleDateString([], { weekday: "short" }),
    );
    const usNow = new Date(2026, 10, 6, 15, 0);
    const lastSaturday = new Date(2026, 9, 31, 0, 30);
    expect(dmTime(lastSaturday, usNow)).toBe(
      lastSaturday.toLocaleDateString([], { weekday: "short" }),
    );
  });

  it("is the date a week back, before the weekday repeats", () => {
    const d = at(10, 23);
    expect(dmTime(d, now)).toBe(
      d.toLocaleDateString([], { month: "short", day: "numeric" }),
    );
  });

  it("carries the year from another year", () => {
    const d = at(12, 31, 12, 2025);
    expect(dmTime(d, now)).toBe(
      d.toLocaleDateString([], {
        month: "short",
        day: "numeric",
        year: "numeric",
      }),
    );
  });
});
