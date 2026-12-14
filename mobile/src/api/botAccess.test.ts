import { create } from "@bufbuild/protobuf";
import { ChannelSchema } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { ManagedChannelSchema } from "@stoop/gen/stoop/chat/v1/chat_pb";
import { BotAccessSchema } from "@stoop/gen/stoop/integrations/v1/bot_pb";
import { describe, expect, it } from "vitest";
import { loadChannelNames } from "./botAccess";

const access = create(BotAccessSchema, {
  spaces: [
    { spaceId: "s1", webhooks: [{ channelId: "c1", name: "A" }] },
    { spaceId: "s2", webhooks: [{ channelId: "c2", name: "B" }] },
    { spaceId: "s3", webhooks: [] },
  ],
});

describe("loadChannelNames", () => {
  it("names channels from the list that includes private ones, only for spaces with webhooks", async () => {
    const asked: string[] = [];
    const names = await loadChannelNames(async ({ spaceId }) => {
      asked.push(spaceId);
      return {
        channels: [
          create(ManagedChannelSchema, { channel: create(ChannelSchema, { id: "c1", name: "ops", private: true }) }),
          create(ManagedChannelSchema, {}),
        ],
      };
    }, access);
    expect(asked.sort()).toEqual(["s1", "s2"]);
    expect(names.c1).toMatchObject({ name: "ops", private: true });
  });

  it("leaves a space that refuses unnamed, and names the others", async () => {
    const names = await loadChannelNames(async ({ spaceId }) => {
      if (spaceId === "s1") throw new Error("permission denied");
      return { channels: [create(ManagedChannelSchema, { channel: create(ChannelSchema, { id: "c2", name: "general" }) })] };
    }, access);
    expect(names).toEqual({ c2: expect.objectContaining({ name: "general" }) });
  });

  it("asks nothing of an empty answer", async () => {
    expect(await loadChannelNames(async () => ({ channels: [] }), undefined)).toEqual({});
  });
});
