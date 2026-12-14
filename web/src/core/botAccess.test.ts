import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import { Permission } from "../gen/stoop/access/v1/access_pb";
import { BotHookAccessSchema } from "../gen/stoop/integrations/v1/bot_pb";
import {
  botMayValue,
  botPostsIntoValue,
  botState,
  botStateNotice,
  sinceLine,
} from "./botAccess";

const hook = (channelId: string, name: string) =>
  create(BotHookAccessSchema, { channelId, name });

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

describe("botPostsIntoValue", () => {
  const known = (id: string) =>
    id === "g" ? { name: "general", private: false } : undefined;

  it("names each channel and hook, a channel not yet known as a channel", () => {
    expect(botPostsIntoValue([hook("g", "Build status")], known)).toBe(
      "#general, through the webhook “Build status”",
    );
    expect(botPostsIntoValue([hook("g", "A"), hook("x", "B")], known)).toBe(
      "#general, through the webhook “A”; a channel, through the webhook “B”",
    );
    expect(botPostsIntoValue([], known)).toBe("");
  });

  it("writes a private channel without its hash", () => {
    expect(
      botPostsIntoValue([hook("p", "H")], () => ({
        name: "ops",
        private: true,
      })),
    ).toBe("ops, through the webhook “H”");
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
