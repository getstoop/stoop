import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { ChannelSchema } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { MessageSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { type MessageReport, MessageReportSchema, MessageReportStatus } from "@stoop/gen/stoop/chat/v1/report_pb";
import { SpaceSchema } from "@stoop/gen/stoop/chat/v1/space_pb";
import { type ServerEvent, ServerEventSchema } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { describe, expect, it } from "vitest";
import { channelText, reportChannelPrivate, reportsFailure, reportsStaleAfter, reportsSubtitle } from "./reportRules";

const report = (fields: Partial<MessageReport> = {}): MessageReport => ({
  ...create(MessageReportSchema, {
    id: "r1",
    channelId: "c1",
    channelName: "general",
    messageId: "m1",
    snapshotText: "Concert tickets for sale",
    status: MessageReportStatus.OPEN,
  }),
  ...fields,
});

const payload = (value: ServerEvent["payload"]) => create(ServerEventSchema, { payload: value }).payload;

describe("reportsFailure", () => {
  it("reads the session ending and the reports not the reader's from the server's code", () => {
    expect(reportsFailure(new ConnectError("no", Code.Unauthenticated))).toBe("ended");
    expect(reportsFailure(new ConnectError("no", Code.NotFound))).toBe("gone");
    expect(reportsFailure(new ConnectError("no", Code.PermissionDenied))).toBe("gone");
  });

  it("takes anything else as the server out of reach", () => {
    expect(reportsFailure(new ConnectError("slow", Code.DeadlineExceeded))).toBe("failed");
    expect(reportsFailure(new Error("offline"))).toBe("failed");
  });
});

describe("reportsSubtitle", () => {
  it("says how many are open, and the space alone with none", () => {
    expect(reportsSubtitle("Elm Street", 2)).toBe("Elm Street · 2 open");
    expect(reportsSubtitle("Elm Street", 0)).toBe("Elm Street");
  });
});

describe("reportChannelPrivate", () => {
  const channels = [
    create(ChannelSchema, { id: "c1", name: "general" }),
    create(ChannelSchema, { id: "c2", name: "book-club", private: true }),
  ];

  it("follows the reader's own list", () => {
    expect(reportChannelPrivate(report(), channels)).toBe(false);
    expect(reportChannelPrivate(report({ channelId: "c2", channelName: "book-club" }), channels)).toBe(true);
  });

  it("takes a channel the server gave no way into as private", () => {
    expect(reportChannelPrivate(report({ channelId: "c9", messageId: "" }), channels)).toBe(true);
  });

  it("does not take a message no longer kept as private", () => {
    expect(reportChannelPrivate(report({ messageId: "", snapshotText: "" }), channels)).toBe(false);
  });
});

describe("channelText", () => {
  it("leaves the # off a private channel, as web does", () => {
    expect(channelText("general", false)).toBe("#general");
    expect(channelText("book-club", true)).toBe("book-club");
  });
});

describe("reportsStaleAfter", () => {
  const held = [report()];

  it("asks again when the space's cases change, and after a reconnect", () => {
    expect(reportsStaleAfter(payload({ case: "reportsChanged", value: { spaceId: "s1" } as never }), "s1", held)).toBe(
      true,
    );
    expect(reportsStaleAfter(payload({ case: "reportsChanged", value: { spaceId: "s2" } as never }), "s1", held)).toBe(
      false,
    );
    expect(reportsStaleAfter(payload({ case: "ready", value: {} as never }), "s1", held)).toBe(true);
  });

  it("asks again when the reader's part in the space or the space changes", () => {
    for (const kind of ["memberRoleChanged", "memberRemoved", "spaceDeleted"] as const) {
      expect(reportsStaleAfter(payload({ case: kind, value: { spaceId: "s1" } as never }), "s1", held)).toBe(true);
      expect(reportsStaleAfter(payload({ case: kind, value: { spaceId: "s2" } as never }), "s1", held)).toBe(false);
    }
    const space = create(SpaceSchema, { id: "s1" });
    expect(reportsStaleAfter(payload({ case: "spaceUpdated", value: { space } as never }), "s1", held)).toBe(true);
    const channel = create(ChannelSchema, { id: "c1", spaceId: "s1" });
    expect(reportsStaleAfter(payload({ case: "channelUpdated", value: channel }), "s1", held)).toBe(true);
  });

  it("asks again when a held case's message is edited, and not for another message", () => {
    const edited = create(MessageSchema, { id: "m1" });
    expect(reportsStaleAfter(payload({ case: "messageUpdated", value: edited }), "s1", held)).toBe(true);
    const other = create(MessageSchema, { id: "m2" });
    expect(reportsStaleAfter(payload({ case: "messageUpdated", value: other }), "s1", held)).toBe(false);
  });

  it("asks again when the reader joins or leaves one of the space's private channels", () => {
    const joined = create(ChannelSchema, { id: "c3", spaceId: "s1", private: true });
    expect(reportsStaleAfter(payload({ case: "channelCreated", value: joined }), "s1", held)).toBe(true);
    expect(reportsStaleAfter(payload({ case: "channelDeleted", value: { spaceId: "s1" } as never }), "s1", held)).toBe(
      true,
    );
    const elsewhere = create(ChannelSchema, { id: "c4", spaceId: "s2" });
    expect(reportsStaleAfter(payload({ case: "channelCreated", value: elsewhere }), "s1", held)).toBe(false);
  });

  it("while a request is out, asks again for any edit in the space, which its answer may predate", () => {
    const edited = create(MessageSchema, { id: "m9", spaceId: "s1" });
    expect(reportsStaleAfter(payload({ case: "messageUpdated", value: edited }), "s1", [], true)).toBe(true);
    expect(reportsStaleAfter(payload({ case: "messageUpdated", value: edited }), "s1", [], false)).toBe(false);
    const elsewhere = create(MessageSchema, { id: "m9", spaceId: "s2" });
    expect(reportsStaleAfter(payload({ case: "messageUpdated", value: elsewhere }), "s1", [], true)).toBe(false);
  });

  it("leaves everything else alone", () => {
    const created = create(MessageSchema, { id: "m3", spaceId: "s1" });
    expect(reportsStaleAfter(payload({ case: "messageCreated", value: created }), "s1", held)).toBe(false);
  });
});
