import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import { Permission } from "../gen/stoop/access/v1/access_pb";
import { ChannelPostPolicy } from "../gen/stoop/chat/v1/channel_pb";
import { BotSchema } from "../gen/stoop/integrations/v1/bot_pb";
import {
  DeliverySchema,
  IncomingWebhookSchema,
} from "../gen/stoop/integrations/v1/webhook_pb";
import {
  absoluteHookUrl,
  deliveryState,
  deliveryText,
  eventLabel,
  hookCanText,
  hookNotPosting,
  hooksStoppedBy,
  hostOf,
  MENTION_EVENT,
  sendsText,
  webhookBotChoices,
} from "./integrations";

describe("integrations helpers", () => {
  it("describes what a hook may do", () => {
    expect(hookCanText({ permissions: [Permission.MESSAGES_POST] })).toBe(
      "Post",
    );
    expect(
      hookCanText({
        permissions: [
          Permission.MESSAGES_POST,
          Permission.MESSAGES_NOTIFY_ENTIRE_CHANNEL,
        ],
      }),
    ).toBe("Post, and use @channel and @here");
  });

  it("shows a member the host only", () => {
    expect(hostOf("https://hooks.example.net/api/webhooks/1/secret?x=1")).toBe(
      "https://hooks.example.net",
    );
    expect(hostOf("http://10.0.0.5:9911/hook")).toBe("http://10.0.0.5:9911");
    expect(hostOf("not a url")).toBe("not a url");
  });

  it("labels events, unknown ones by key", () => {
    expect(eventLabel("message.created")).toBe("A message is posted");
    expect(eventLabel("webhook.test")).toBe("webhook.test");
  });

  it("names the mention trigger's bot when it can", () => {
    expect(eventLabel(MENTION_EVENT, "helper")).toBe(
      "A message mentions @helper",
    );
    expect(eventLabel(MENTION_EVENT)).toBe("A message mentions a bot");
    expect(eventLabel("message.created", "helper")).toBe("A message is posted");
  });

  it("lists what a hook sends, the mention trigger with its handle", () => {
    const handles: Record<string, string> = { "bot-1": "helper" };
    const handleOf = (userId: string) => handles[userId];
    expect(
      sendsText(
        {
          eventTypes: ["message.created", MENTION_EVENT],
          mentionUserId: "bot-1",
        },
        handleOf,
      ),
    ).toBe("A message is posted, A message mentions @helper");
    // A bot the reader can't look up, such as one that left the space.
    expect(
      sendsText(
        { eventTypes: [MENTION_EVENT], mentionUserId: "bot-2" },
        handleOf,
      ),
    ).toBe("A message mentions a bot");
    expect(
      sendsText({ eventTypes: ["member.joined"], mentionUserId: "" }, handleOf),
    ).toBe("Someone joins");
  });

  it("summarises a delivery", () => {
    const done = create(DeliverySchema, {
      attempts: 3,
      statusCode: 200,
      finishedAt: timestampFromDate(new Date()),
    });
    expect(deliveryState(done)).toBe("delivered");
    expect(deliveryText(done)).toBe("Delivered (HTTP 200) · 3 attempts");
    const dead = create(DeliverySchema, {
      attempts: 4,
      error: "dial tcp: connection refused",
      finishedAt: timestampFromDate(new Date()),
    });
    expect(deliveryState(dead)).toBe("failed");
    expect(deliveryText(dead)).toBe(
      "Failed (dial tcp: connection refused) · 4 attempts",
    );
    const waiting = create(DeliverySchema, { attempts: 0 });
    expect(deliveryState(waiting)).toBe("pending");
    expect(deliveryText(waiting)).toBe("Waiting to send · 0 attempts");
    const retrying = create(DeliverySchema, { attempts: 1, statusCode: 500 });
    expect(deliveryState(retrying)).toBe("pending");
    expect(deliveryText(retrying)).toBe("Retrying · 1 attempt");
  });

  it("completes a bare hook path with the origin", () => {
    expect(absoluteHookUrl("/hooks/abc", "https://stoop.example.com/")).toBe(
      "https://stoop.example.com/hooks/abc",
    );
    expect(absoluteHookUrl("https://x.example/hooks/abc", "https://y")).toBe(
      "https://x.example/hooks/abc",
    );
  });
});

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
