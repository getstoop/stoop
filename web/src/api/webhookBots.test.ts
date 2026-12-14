import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import { Permission } from "../gen/stoop/access/v1/access_pb";
import { ChannelPostPolicy } from "../gen/stoop/chat/v1/channel_pb";
import { BotSchema } from "../gen/stoop/integrations/v1/bot_pb";
import { IncomingWebhookSchema } from "../gen/stoop/integrations/v1/webhook_pb";
import {
  botState,
  hookNotPosting,
  hooksStoppedBy,
  webhookBotChoices,
} from "./integrations";

const post = [Permission.MESSAGES_POST];
const announce = [
  Permission.MESSAGES_POST,
  Permission.MESSAGES_POST_ANNOUNCEMENTS,
];
const hook = (
  id: string,
  channelId: string,
  permissions: Permission[],
  enabled = true,
) => create(IncomingWebhookSchema, { id, channelId, permissions, enabled });

describe("which bots a webhook may post as", () => {
  const members = [
    { userId: "p1", username: "casey", displayName: "Casey" },
    { userId: "b1", username: "deploy", displayName: "Deploy bot" },
    { userId: "b2", username: "backups", displayName: "" },
    { userId: "b3", username: "welcome", displayName: "Welcome" },
  ];
  const bots = [
    create(BotSchema, { id: "b1" }),
    create(BotSchema, { id: "b2", stopped: true }),
    create(BotSchema, {
      id: "b3",
      deactivatedAt: timestampFromDate(new Date()),
    }),
    create(BotSchema, { id: "b4" }),
  ];

  it("offers only bots in the space that run", () => {
    expect(webhookBotChoices(members, bots)).toEqual([
      { id: "b1", label: "Deploy bot" },
    ]);
  });

  it("offers a bot by its username when it has no display name", () => {
    expect(
      webhookBotChoices(members, [create(BotSchema, { id: "b2" })]),
    ).toEqual([{ id: "b2", label: "backups" }]);
  });

  it("offers nothing until both lists are in", () => {
    expect(webhookBotChoices(undefined, bots)).toEqual([]);
    expect(webhookBotChoices(members, undefined)).toEqual([]);
  });
});

describe("botState", () => {
  it("tells active, stopped and deactivated apart", () => {
    expect(botState(create(BotSchema, {}))).toBe("active");
    expect(botState(create(BotSchema, { stopped: true }))).toBe("stopped");
    expect(
      botState(
        create(BotSchema, {
          stopped: true,
          deactivatedAt: timestampFromDate(new Date()),
        }),
      ),
    ).toBe("deactivated");
  });
});

describe("webhooks into an announcement channel", () => {
  it("lists those a change to an announcement channel would stop", () => {
    const hooks = [
      hook("a", "news", post),
      hook("b", "news", announce),
      hook("c", "news", post, false),
      hook("d", "general", post),
    ];
    expect(hooksStoppedBy(hooks, "news").map((h) => h.id)).toEqual(["a"]);
    expect(hooksStoppedBy(hooks, "random")).toEqual([]);
  });

  it("marks a hook that is on but can't post there", () => {
    const announcements = { postPolicy: ChannelPostPolicy.ADMINS };
    const open = { postPolicy: ChannelPostPolicy.EVERYONE };
    expect(hookNotPosting(hook("a", "x", post), announcements)).toBe(true);
    expect(hookNotPosting(hook("a", "x", announce), announcements)).toBe(false);
    expect(hookNotPosting(hook("a", "x", post, false), announcements)).toBe(
      false,
    );
    expect(hookNotPosting(hook("a", "x", post), open)).toBe(false);
    expect(hookNotPosting(hook("a", "x", post), undefined)).toBe(false);
  });
});
