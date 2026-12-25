import { describe, expect, it } from "vitest";
import {
  type ActivityItem,
  ActivityKind,
} from "../gen/stoop/chat/v1/activity_pb";
import {
  activityEntryKey,
  activityPath,
  activityTime,
  activityVerb,
} from "./activity";

const item = (id: string, over: Partial<ActivityItem> = {}): ActivityItem =>
  ({
    id,
    kind: ActivityKind.MENTION,
    spaceId: "s1",
    channelId: "general",
    messageId: `m-${id}`,
    preview: "",
    muted: false,
    ...over,
  }) as ActivityItem;

describe("activityVerb", () => {
  it("names each kind", () => {
    expect(activityVerb(ActivityKind.MENTION)).toBe("mentioned you");
    expect(activityVerb(ActivityKind.REPLY)).toBe("replied to you");
    expect(activityVerb(ActivityKind.DM)).toBe("sent you a direct message");
    expect(activityVerb(ActivityKind.THREAD_REPLY)).toBe("replied in a thread");
    expect(activityVerb(ActivityKind.REPORT)).toBe("reported a message");
    expect(activityVerb(ActivityKind.USER_REPORT)).toBe("reported a person");
  });

  // A kind this build does not know about still reads as something that
  // happened to you rather than as a blank.
  it("falls back to a mention", () => {
    expect(activityVerb(ActivityKind.UNSPECIFIED)).toBe("mentioned you");
    expect(activityVerb(99 as ActivityKind)).toBe("mentioned you");
  });
});

describe("activityPath", () => {
  it("points a report at its space's Reports, with no channel", () => {
    const report = item("r1", {
      kind: ActivityKind.REPORT,
      channelId: "",
      messageId: "",
    });
    expect(activityPath(report)).toBe("/s/s1/settings?tab=reports");
  });

  it("points a person report at the server admin's Reports", () => {
    const report = item("u1", {
      kind: ActivityKind.USER_REPORT,
      spaceId: "",
      channelId: "",
      messageId: "",
    });
    expect(activityPath(report)).toBe("/admin?tab=reports");
  });

  it("points anything else at its channel or conversation", () => {
    expect(activityPath(item("a"))).toBe("/s/s1/c/general");
    expect(
      activityPath(
        item("b", { kind: ActivityKind.DM, spaceId: "", channelId: "dm1" }),
      ),
    ).toBe("/dm/dm1");
  });
});

describe("activityEntryKey", () => {
  it("is the conversation for a direct message", () => {
    expect(
      activityEntryKey(
        item("x", { kind: ActivityKind.DM, spaceId: "", channelId: "ada" }),
      ),
    ).toBe("ada");
  });

  it("is the thread for a thread reply", () => {
    expect(
      activityEntryKey(
        item("x", { kind: ActivityKind.THREAD_REPLY, threadRootId: "root1" }),
      ),
    ).toBe("root1");
  });

  it("is the thread for a direct message's reply in one", () => {
    const reply = { kind: ActivityKind.DM, spaceId: "", channelId: "ada" };
    expect(
      activityEntryKey(item("x", { ...reply, threadRootId: "root1" })),
    ).toBe("root1");
  });

  it("is the conversation for a reply also sent there, the thread in a space", () => {
    for (const kind of [ActivityKind.DM, ActivityKind.THREAD_REPLY]) {
      const reply = { kind, threadRootId: "root1", inChannel: true };
      expect(
        activityEntryKey(
          item("x", { ...reply, spaceId: "", channelId: "ada" }),
        ),
      ).toBe("ada");
    }
    const inSpace = {
      kind: ActivityKind.THREAD_REPLY,
      spaceId: "s1",
      threadRootId: "root1",
      inChannel: true,
    };
    expect(activityEntryKey(item("x", inSpace))).toBe("root1");
  });

  it("is the item itself for a mention or a reply", () => {
    expect(activityEntryKey(item("x"))).toBe("x");
    expect(activityEntryKey(item("y", { kind: ActivityKind.REPLY }))).toBe("y");
  });
});

describe("activityTime", () => {
  const now = new Date(2026, 9, 30, 15, 0);
  const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000);

  it("says how long ago within a day", () => {
    expect(activityTime(ago(20), true, now)).toBe("just now");
    expect(activityTime(ago(3 * 60), true, now)).toBe("3m ago");
    expect(activityTime(ago(2 * 3600), false, now)).toBe("2h ago");
  });

  it("past a day, carries the date only when dated", () => {
    const old = new Date(2026, 9, 27, 9, 5);
    const time = old.toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
    });
    expect(activityTime(old, false, now)).toBe(time);
    expect(activityTime(old, true, now)).toContain(time);
    expect(activityTime(old, true, now)).not.toBe(time);
  });
});
