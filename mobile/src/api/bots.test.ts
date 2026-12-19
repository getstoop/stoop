import { create } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import { BotSchema } from "@stoop/gen/stoop/integrations/v1/bot_pb";
import { MessageAuthorSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { describe, expect, it } from "vitest";
import { botsGoing } from "./bots";

const by = (id: string) => create(MessageAuthorSchema, { id });

describe("botsGoing", () => {
  it("is the bots this account made that still run", () => {
    const mine = create(BotSchema, { id: "b1", creator: by("me") });
    const stopped = create(BotSchema, { id: "b2", creator: by("me"), deactivatedAt: timestampNow() });
    const theirs = create(BotSchema, { id: "b3", creator: by("ada") });
    const orphan = create(BotSchema, { id: "b4" });
    expect(botsGoing([mine, stopped, theirs, orphan], "me")).toEqual([mine]);
  });
});
