import { ActivityKind } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { describe, expect, it } from "vitest";
import type { NotificationData } from "./content";
import { notificationRoute, placeOf, type TapScene, tapAction } from "./open";

const mention: NotificationData = {
  serverId: "a",
  itemId: "item",
  kind: ActivityKind.MENTION,
  spaceId: "space",
  channelId: "general",
  threadRootId: "",
  messageId: "m1",
  inChannel: true,
};
const reply = { ...mention, threadRootId: "root" };
const dm = { ...mention, kind: ActivityKind.DM, spaceId: "" };
const report = { ...mention, kind: ActivityKind.REPORT, channelId: "", messageId: "" };

const channel = ["s", "[id]", "space", "[spaceId]", "channel", "[channelId]"];
const thread = [...channel, "thread", "[rootId]"];
const pins = [...channel, "pins"];
const members = [...channel, "members"];
const onChannel = { id: "a", spaceId: "space", channelId: "general" };

describe("a notification's route", () => {
  it("is its channel at the message", () => {
    expect(notificationRoute(mention)).toEqual({
      pathname: "/s/[id]/space/[spaceId]/channel/[channelId]",
      params: { id: "a", spaceId: "space", channelId: "general", focus: "m1" },
    });
  });

  it("is its thread at the reply when it has one", () => {
    expect(notificationRoute(reply)).toEqual({
      pathname: "/s/[id]/space/[spaceId]/channel/[channelId]/thread/[rootId]",
      params: { id: "a", spaceId: "space", channelId: "general", rootId: "root", focus: "m1" },
    });
  });

  it("is the conversation for a direct message, and its thread", () => {
    expect(notificationRoute(dm)).toEqual({
      pathname: "/s/[id]/dm/[channelId]",
      params: { id: "a", channelId: "general", focus: "m1" },
    });
    expect(notificationRoute({ ...dm, threadRootId: "root" })).toEqual({
      pathname: "/s/[id]/dm/[channelId]/thread/[rootId]",
      params: { id: "a", channelId: "general", rootId: "root", focus: "m1" },
    });
  });
});

describe("a report's route", () => {
  it("is its space's Reports, which names no channel or message", () => {
    expect(notificationRoute(report)).toEqual({
      pathname: "/s/[id]/space/[spaceId]/reports",
      params: { id: "a", spaceId: "space" },
    });
  });

  it("is here on that space's Reports, and elsewhere on another's", () => {
    const reports = ["s", "[id]", "space", "[spaceId]", "reports"];
    expect(placeOf(notificationRoute(report), reports, { id: "a", spaceId: "space" })).toBe("here");
    expect(placeOf(notificationRoute(report), reports, { id: "a", spaceId: "other" })).toBe("elsewhere");
  });
});

describe("where a notification's screen is", () => {
  it("is here on its own screen, whatever message that was opened at", () => {
    expect(placeOf(notificationRoute(mention), channel, { ...onChannel, focus: "m0" })).toBe("here");
    expect(placeOf(notificationRoute(reply), thread, { ...onChannel, rootId: "root" })).toBe("here");
    expect(placeOf(notificationRoute(dm), ["s", "[id]", "dm", "[channelId]"], { id: "a", channelId: "general" })).toBe(
      "here",
    );
  });

  it("is under one of its channel's threads, and a conversation under one of its own", () => {
    expect(placeOf(notificationRoute(mention), thread, { ...onChannel, rootId: "root" })).toBe("under");
    expect(
      placeOf(notificationRoute(dm), ["s", "[id]", "dm", "[channelId]", "thread", "[rootId]"], {
        id: "a",
        channelId: "general",
        rootId: "root",
      }),
    ).toBe("under");
  });

  it("is under its channel's pinned messages", () => {
    expect(placeOf(notificationRoute(mention), pins, onChannel)).toBe("under");
    expect(placeOf(notificationRoute(mention), pins, { ...onChannel, channelId: "other" })).toBe("elsewhere");
    // A reply's thread is not under the pins: it is pushed.
    expect(placeOf(notificationRoute(reply), pins, onChannel)).toBe("elsewhere");
  });

  it("is under its channel's members", () => {
    expect(placeOf(notificationRoute(mention), members, onChannel)).toBe("under");
    expect(placeOf(notificationRoute(mention), members, { ...onChannel, channelId: "other" })).toBe("elsewhere");
    // A reply's thread is not under the members: it is pushed.
    expect(placeOf(notificationRoute(reply), members, onChannel)).toBe("elsewhere");
  });

  it("is under its group conversation's people", () => {
    const people = ["s", "[id]", "dm", "[channelId]", "people"];
    expect(placeOf(notificationRoute(dm), people, { id: "a", channelId: dm.channelId })).toBe("under");
    expect(placeOf(notificationRoute(dm), people, { id: "a", channelId: "other" })).toBe("elsewhere");
  });

  it("is elsewhere from anything else", () => {
    expect(placeOf(notificationRoute(mention), channel, { ...onChannel, channelId: "other" })).toBe("elsewhere");
    expect(placeOf(notificationRoute(mention), channel, { ...onChannel, id: "b" })).toBe("elsewhere");
    expect(placeOf(notificationRoute(reply), channel, onChannel)).toBe("elsewhere");
    expect(placeOf(notificationRoute(reply), thread, { ...onChannel, rootId: "another" })).toBe("elsewhere");
    expect(placeOf(notificationRoute(mention), ["s", "[id]", "(tabs)", "activity"], { id: "a" })).toBe("elsewhere");
    expect(placeOf(notificationRoute(mention), ["servers"], {})).toBe("elsewhere");
  });
});

describe("what a tap does", () => {
  const scene = (over: Partial<TapScene> = {}): TapScene => ({
    serverId: "a",
    saved: ["a", "b"],
    mounting: false,
    segments: ["s", "[id]", "(tabs)", "activity"],
    params: { id: "a" },
    roomOpen: false,
    ...over,
  });
  const route = notificationRoute(mention);

  it("pushes from anywhere else on its server", () => {
    expect(tapAction(mention, scene())).toEqual({ do: "open", route, how: "push" });
    expect(tapAction(mention, scene({ segments: channel, params: { ...onChannel, channelId: "other" } }))).toEqual({
      do: "open",
      route,
      how: "push",
    });
  });

  it("goes back to the channel under its pinned messages", () => {
    expect(tapAction(mention, scene({ segments: pins, params: onChannel }))).toEqual({
      do: "open",
      route,
      how: "back",
    });
  });

  it("sends the screen it points at to the message", () => {
    expect(tapAction(mention, scene({ segments: channel, params: onChannel }))).toEqual({
      do: "open",
      route,
      how: "focus",
    });
  });

  it("goes back to the channel from one of its threads", () => {
    expect(tapAction(mention, scene({ segments: thread, params: { ...onChannel, rootId: "root" } }))).toEqual({
      do: "open",
      route,
      how: "back",
    });
  });

  it("closes what is over the server and pushes, without a look at what is beneath", () => {
    expect(tapAction(mention, scene({ segments: ["servers"], params: {} }))).toEqual({
      do: "open",
      route,
      close: "over",
      how: "push",
    });
    expect(tapAction(mention, scene({ segments: ["sign-in"], params: onChannel }))).toEqual({
      do: "open",
      route,
      close: "over",
      how: "push",
    });
  });

  it("closes New message or Add a space and pushes", () => {
    for (const sheet of ["new-message", "add-space"]) {
      expect(tapAction(mention, scene({ segments: ["s", "[id]", sheet] }))).toEqual({
        do: "open",
        route,
        close: "sheet",
        how: "push",
      });
    }
  });

  it("pushes as the layout mounts, whatever the screen in front is said to be", () => {
    const mounting = { do: "open", route, close: "over", how: "push" };
    expect(tapAction(mention, scene({ mounting: true }))).toEqual(mounting);
    expect(tapAction(mention, scene({ mounting: true, segments: channel, params: onChannel }))).toEqual(mounting);
    expect(tapAction(mention, scene({ mounting: true, segments: ["s", "[id]", "new-message"] }))).toEqual(mounting);
  });

  it("pushes a report's Reports rather than showing its space, which names no channel", () => {
    const reports = notificationRoute(report);
    expect(tapAction(report, scene())).toEqual({ do: "open", route: reports, how: "push" });
    expect(tapAction(report, scene({ mounting: true }))).toEqual({
      do: "open",
      route: reports,
      close: "over",
      how: "push",
    });
    expect(
      tapAction(report, scene({ segments: ["s", "[id]", "space", "[spaceId]", "reports"], params: { id: "a", spaceId: "space" } })),
    ).toEqual({ do: "open", route: reports, how: "focus" });
  });

  it("pushes the server's Reports for a person report, which names nothing", () => {
    const userReport = { ...mention, kind: ActivityKind.USER_REPORT, spaceId: "", channelId: "", messageId: "" };
    const route = notificationRoute(userReport);
    expect(route).toEqual({ pathname: "/s/[id]/user-reports", params: { id: "a" } });
    expect(tapAction(userReport, scene())).toEqual({ do: "open", route, how: "push" });
    expect(tapAction(userReport, scene({ segments: ["s", "[id]", "user-reports"], params: { id: "a" } }))).toEqual({
      do: "open",
      route,
      how: "focus",
    });
  });

  it("swaps to another saved server, mounting or not", () => {
    const other = { ...mention, serverId: "b" };
    expect(tapAction(other, scene())).toEqual({ do: "swap", serverId: "b" });
    expect(tapAction(other, scene({ mounting: true }))).toEqual({ do: "swap", serverId: "b" });
  });

  it("opens a channel with no message named where it stands, and has no item", () => {
    const link = { serverId: "a", spaceId: "space", channelId: "general", threadRootId: "", messageId: "" };
    expect(tapAction(link, scene())).toEqual({
      do: "open",
      route: {
        pathname: "/s/[id]/space/[spaceId]/channel/[channelId]",
        params: { id: "a", spaceId: "space", channelId: "general" },
      },
      how: "push",
    });
  });

  it("shows a space with no channel named on the Spaces tab, there already as the layout mounts", () => {
    const space = { serverId: "a", spaceId: "space", channelId: "", threadRootId: "", messageId: "" };
    expect(tapAction(space, scene())).toEqual({ do: "space", spaceId: "space", shown: false });
    expect(tapAction(space, scene({ segments: channel, params: onChannel }))).toEqual({
      do: "space",
      spaceId: "space",
      shown: false,
    });
    expect(tapAction(space, scene({ mounting: true }))).toEqual({ do: "space", spaceId: "space", shown: true });
    expect(tapAction({ ...space, serverId: "b" }, scene())).toEqual({ do: "swap", serverId: "b" });
  });

  describe("in a voice room whose screen is open", () => {
    const at = { id: "a", spaceId: "space", channelId: "general" };
    const room = { pathname: "/s/[id]/space/[spaceId]/voice/[channelId]", params: { ...at, focus: "m1" } };
    const inFront = { segments: ["s", "[id]", "space", "[spaceId]", "voice", "[channelId]"], params: at, roomOpen: true };

    it("shows the message there, the room in front or under other screens", () => {
      expect(tapAction(mention, scene(inFront))).toEqual({ do: "room", route: room });
      expect(tapAction(mention, scene({ segments: thread, params: { ...at, rootId: "root" }, roomOpen: true }))).toEqual({
        do: "room",
        route: room,
      });
    });

    it("closes what is over the server first", () => {
      expect(tapAction(mention, scene({ segments: ["servers"], roomOpen: true }))).toEqual({
        do: "room",
        route: room,
        close: "over",
      });
    });

    it("goes to the room itself for a link that names no message", () => {
      expect(tapAction({ ...mention, messageId: "" }, scene(inFront))).toEqual({
        do: "room",
        route: { ...room, params: at },
      });
    });

    it("still pushes a reply's thread, and a report's Reports", () => {
      expect(tapAction(reply, scene(inFront))).toEqual({ do: "open", route: notificationRoute(reply), how: "push" });
      expect(tapAction(report, scene(inFront))).toEqual({ do: "open", route: notificationRoute(report), how: "push" });
    });

    it("pushes as the layout mounts, when the stack is not this server's yet", () => {
      expect(tapAction(mention, scene({ ...inFront, mounting: true }))).toEqual({
        do: "open",
        route,
        close: "over",
        how: "push",
      });
    });
  });

  it("drops a tap for a server forgotten since", () => {
    expect(tapAction({ ...mention, serverId: "gone" }, scene())).toEqual({ do: "drop" });
  });
});
