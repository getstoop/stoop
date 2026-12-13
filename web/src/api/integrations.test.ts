import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import { Permission } from "../gen/stoop/access/v1/access_pb";
import { DeliverySchema } from "../gen/stoop/integrations/v1/webhook_pb";
import {
  absoluteHookUrl,
  deliveryState,
  deliveryText,
  eventLabel,
  hookCanText,
  hostOf,
  MENTION_EVENT,
  sendsText,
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
