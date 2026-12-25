import { type ActivityItem, ActivityKind } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { describe, expect, it } from "vitest";
import { notificationContent, notificationData } from "./content";

const server = { id: "abc123", name: "Elm Street" };

const item = (over: Partial<ActivityItem> = {}): ActivityItem =>
  ({
    id: "i1",
    kind: ActivityKind.MENTION,
    spaceId: "s1",
    channelId: "c1",
    messageId: "m1",
    actor: { id: "u1", username: "priya", displayName: "Priya Shah" },
    preview: "@ada are you coming?",
    muted: false,
    threadRootId: "",
    inChannel: true,
    ...over,
  }) as ActivityItem;

const dm = (over: Partial<ActivityItem> = {}) => item({ kind: ActivityKind.DM, spaceId: "", channelId: "d1", ...over });

const report = (over: Partial<ActivityItem> = {}) =>
  item({ kind: ActivityKind.REPORT, channelId: "", messageId: "", preview: "Concert tickets for sale", ...over });

describe("notificationContent", () => {
  it("titles a mention with who did what, and says the preview", () => {
    const content = notificationContent(item(), server, {}, { manyServers: false });
    expect(content.title).toBe("Priya Shah mentioned you");
    expect(content.body).toBe("@ada are you coming?");
  });

  it("titles a reply and a thread's reply by their verbs", () => {
    expect(notificationContent(item({ kind: ActivityKind.REPLY }), server, {}, { manyServers: false }).title).toBe(
      "Priya Shah replied to you",
    );
    expect(notificationContent(item({ kind: ActivityKind.THREAD_REPLY }), server, {}, { manyServers: false }).title).toBe(
      "Priya Shah replied in a thread",
    );
  });

  it("titles a direct message with the sender alone", () => {
    expect(notificationContent(dm(), server, {}, { manyServers: false }).title).toBe("Priya Shah");
  });

  it("names the actor by username, then as Someone", () => {
    const unnamed = { id: "u1", username: "priya", displayName: "" } as ActivityItem["actor"];
    expect(notificationContent(dm({ actor: unnamed }), server, {}, { manyServers: false }).title).toBe("priya");
    expect(notificationContent(item({ actor: undefined }), server, {}, { manyServers: false }).title).toBe("Someone mentioned you");
  });

  it("has no subtitle for a direct message with one server saved", () => {
    expect(notificationContent(dm(), server, {}, { manyServers: false }).subtitle).toBeUndefined();
  });

  it("says where, nearest first: the channel, the space, the server", () => {
    expect(notificationContent(item(), server, { channel: "general" }, { manyServers: false }).subtitle).toBe("#general");
    expect(notificationContent(item(), server, { channel: "general", space: "Neighbours" }, { manyServers: false }).subtitle).toBe(
      "#general · Neighbours",
    );
    expect(notificationContent(item(), server, { channel: "general", space: "Neighbours" }, { manyServers: true }).subtitle).toBe(
      "#general · Neighbours · Elm Street",
    );
  });

  it("says only the server for a direct message, and for a channel not known yet", () => {
    expect(notificationContent(dm(), server, {}, { manyServers: true }).subtitle).toBe("Elm Street");
    expect(notificationContent(item(), server, {}, { manyServers: true }).subtitle).toBe("Elm Street");
    expect(notificationContent(item(), server, {}, { manyServers: false }).subtitle).toBeUndefined();
  });

  it("is identified by its entry under its server", () => {
    expect(notificationContent(item(), server, {}, { manyServers: false }).identifier).toBe("abc123:i1");
    expect(notificationContent(dm(), server, {}, { manyServers: false }).identifier).toBe("abc123:d1");
    // A reply in a thread there leaves the conversation's own alone.
    const inThread = dm({ threadRootId: "root", inChannel: false });
    expect(notificationContent(inThread, server, {}, { manyServers: false }).identifier).toBe("abc123:root");
    // One also sent to the conversation is a message there.
    for (const kind of [ActivityKind.DM, ActivityKind.THREAD_REPLY]) {
      const alsoSent = dm({ kind, threadRootId: "root" });
      expect(notificationContent(alsoSent, server, {}, { manyServers: false }).identifier).toBe("abc123:d1");
    }
    const reply = item({ kind: ActivityKind.THREAD_REPLY, threadRootId: "root" });
    expect(notificationContent(reply, server, {}, { manyServers: false }).identifier).toBe("abc123:root");
  });

  it("carries where to go as plain values", () => {
    const reply = item({ kind: ActivityKind.THREAD_REPLY, threadRootId: "root" });
    expect(notificationContent(reply, server, {}, { manyServers: false }).data).toEqual({
      serverId: "abc123",
      itemId: "i1",
      kind: ActivityKind.THREAD_REPLY,
      spaceId: "s1",
      channelId: "c1",
      threadRootId: "root",
      messageId: "m1",
      inChannel: true,
    });
  });
});

describe("a report's notification", () => {
  it("says who reported a message and names the space, never the message", () => {
    const content = notificationContent(report(), server, { space: "Neighbours" }, { manyServers: false });
    expect(content.title).toBe("Priya Shah reported a message");
    expect(content.subtitle).toBeUndefined();
    expect(content.body).toBe("Neighbours");
  });

  it("names the server when more than one is saved", () => {
    expect(notificationContent(report(), server, { space: "Neighbours" }, { manyServers: true }).subtitle).toBe(
      "Elm Street",
    );
  });

  it("names nobody with the text hidden, and still the space", () => {
    const content = notificationContent(report(), server, { space: "Neighbours" }, { manyServers: false, showText: false });
    expect(content.title).toBe("Someone reported a message");
    expect(content.body).toBe("Neighbours");
  });

  it("is its own item, and carries its space with no channel or message", () => {
    const content = notificationContent(report(), server, {}, { manyServers: false });
    expect(content.identifier).toBe("abc123:i1");
    expect(content.body).toBe("");
    expect(notificationData({ ...content.data })).toEqual(content.data);
  });
});

describe("a person report's notification", () => {
  const userReport = (over: Partial<ActivityItem> = {}) =>
    item({ kind: ActivityKind.USER_REPORT, spaceId: "", channelId: "", messageId: "", preview: "", ...over });

  it("says who reported a person and names the server, never the person", () => {
    const content = notificationContent(userReport(), server, {}, { manyServers: true });
    expect(content.title).toBe("Priya Shah reported a person");
    expect(content.subtitle).toBeUndefined();
    expect(content.body).toBe("Elm Street");
  });

  it("never says a preview, whatever the server sends", () => {
    expect(notificationContent(userReport({ preview: "Dev Okafor" }), server, {}, { manyServers: false }).body).toBe(
      "Elm Street",
    );
  });

  it("names nobody with the text hidden", () => {
    const content = notificationContent(userReport(), server, {}, { manyServers: false, showText: false });
    expect(content.title).toBe("Someone reported a person");
    expect(content.body).toBe("Elm Street");
  });

  it("carries no space, channel or message, and comes back as it was sent", () => {
    const { data } = notificationContent(userReport(), server, {}, { manyServers: false });
    expect(data).toMatchObject({ kind: ActivityKind.USER_REPORT, spaceId: "", channelId: "", messageId: "" });
    expect(notificationData({ ...data })).toEqual(data);
  });
});

describe("notificationData", () => {
  const sent = notificationContent(item(), server, {}, { manyServers: false }).data;

  it("comes back as it was sent", () => {
    expect(notificationData({ ...sent })).toEqual(sent);
    const direct = notificationContent(dm(), server, {}, { manyServers: false }).data;
    expect(notificationData({ ...direct, extra: 1 })).toEqual(direct);
  });

  it("is nothing when it isn't the payload", () => {
    expect(notificationData(undefined)).toBeNull();
    expect(notificationData(null)).toBeNull();
    expect(notificationData("a")).toBeNull();
    expect(notificationData({})).toBeNull();
    expect(notificationData({ ...sent, serverId: "" })).toBeNull();
    expect(notificationData({ ...sent, itemId: "" })).toBeNull();
    expect(notificationData({ ...sent, channelId: 7 })).toBeNull();
    expect(notificationData({ ...sent, messageId: undefined })).toBeNull();
    expect(notificationData({ ...sent, threadRootId: null })).toBeNull();
    expect(notificationData({ ...sent, spaceId: undefined })).toBeNull();
    expect(notificationData({ ...sent, kind: "mention" })).toBeNull();
    expect(notificationData({ ...sent, inChannel: undefined })).toBeNull();
  });

  it("takes a report with no channel or message, and never without its space", () => {
    const reported = { ...sent, kind: ActivityKind.REPORT, channelId: "", messageId: "" };
    expect(notificationData(reported)).toEqual(reported);
    expect(notificationData({ ...reported, spaceId: "" })).toBeNull();
    // Only a report goes without them.
    expect(notificationData({ ...sent, channelId: "" })).toBeNull();
    expect(notificationData({ ...sent, messageId: "" })).toBeNull();
  });
});

describe("notificationContent with the text hidden", () => {
  const hidden = (over: Partial<ActivityItem> = {}, names = { channel: "book-club", space: "Neighbours" }) =>
    notificationContent(item(over), server, names, { manyServers: false, showText: false });

  it("names neither who nor what, and still says where", () => {
    const content = hidden();
    expect(content.title).toBe("Someone mentioned you");
    expect(content.subtitle).toBe("#book-club · Neighbours");
    expect(content.body).toBe("");
    expect(JSON.stringify(content)).not.toContain("Priya");
    expect(JSON.stringify(content)).not.toContain("coming");
  });

  it("keeps the verb of a reply and a thread's reply", () => {
    expect(hidden({ kind: ActivityKind.REPLY }).title).toBe("Someone replied to you");
    expect(hidden({ kind: ActivityKind.THREAD_REPLY }).title).toBe("Someone replied in a thread");
  });

  it("titles a direct message without its sender", () => {
    const content = notificationContent(dm(), server, {}, { manyServers: false, showText: false });
    expect(content.title).toBe("New direct message");
    expect(content.body).toBe("");
  });

  it("carries the same data and identifier as with the text shown", () => {
    const shown = notificationContent(item(), server, {}, { manyServers: false });
    const content = notificationContent(item(), server, {}, { manyServers: false, showText: false });
    expect(content.data).toEqual(shown.data);
    expect(content.identifier).toBe(shown.identifier);
  });
});
