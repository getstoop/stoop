import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import { Permission } from "../gen/stoop/access/v1/access_pb";
import { MessageAuthorSchema } from "../gen/stoop/chat/v1/message_pb";
import { BotSchema } from "../gen/stoop/integrations/v1/bot_pb";
import {
  botMayValue,
  botState,
  botStateNotice,
  botsGoing,
  sinceLine,
} from "./botAccess";

describe("botState", () => {
  it("is deactivated once deactivated, stopped while its creator is, else active", () => {
    const at = timestampFromDate(new Date());
    expect(botState({ deactivatedAt: at, stopped: true })).toBe("deactivated");
    expect(botState({ deactivatedAt: undefined, stopped: true })).toBe(
      "stopped",
    );
    expect(botState({ deactivatedAt: undefined, stopped: false })).toBe(
      "active",
    );
  });
});

describe("botMayValue", () => {
  it("names what the tokens carry, or that there is no token", () => {
    expect(botMayValue([Permission.MESSAGES_POST], "Test")).toBe(
      "Post messages",
    );
    expect(botMayValue([], "Home lab")).toBe(
      "Nothing yet. It has no token for Home lab.",
    );
  });
});

describe("botStateNotice", () => {
  it("says nothing of a running bot", () => {
    expect(botStateNotice("active", "Deploy bot")).toBe("");
    expect(botStateNotice("stopped", "Deploy bot")).toBe(
      "Deploy bot is deactivated.",
    );
    expect(botStateNotice("deactivated", "Deploy bot")).toBe(
      "Deploy bot is deactivated. It can't act again; its messages stay.",
    );
  });
});

describe("sinceLine", () => {
  it("says who added a bot, for those who know", () => {
    expect(sinceLine(true, "December 14, 2026", "Casey")).toBe(
      "Added December 14, 2026 by Casey",
    );
    expect(sinceLine(true, "December 14, 2026")).toBe(
      "Added December 14, 2026",
    );
    expect(sinceLine(false, "December 14, 2026")).toBe(
      "Member since December 14, 2026",
    );
  });
});

describe("botsGoing", () => {
  it("is the bots this account made that still run", () => {
    const by = (id: string) => create(MessageAuthorSchema, { id });
    const mine = create(BotSchema, { id: "b1", creator: by("me") });
    const stopped = create(BotSchema, {
      id: "b2",
      creator: by("me"),
      deactivatedAt: timestampFromDate(new Date()),
    });
    const theirs = create(BotSchema, { id: "b3", creator: by("ada") });
    const orphan = create(BotSchema, { id: "b4" });
    expect(botsGoing([mine, stopped, theirs, orphan], "me")).toEqual([mine]);
  });
});
