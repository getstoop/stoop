import { create } from "@bufbuild/protobuf";
import { EventResponse, type Message, MessageSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { AccessibilityInfo } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pendingAnswer, pressEventAnswer } from "./pendingAnswers";

vi.mock("react-native", () => ({ AccessibilityInfo: { announceForAccessibility: vi.fn() } }));

// An event's card, the reader ("me") going.
const card = (): Message =>
  create(MessageSchema, {
    id: "e1",
    channelId: "c1",
    event: {
      kind: { case: "scheduledEvent", value: { title: "Movie night", going: [{ id: "me" }] } },
    },
  });

// An answer the test settles by hand.
function held() {
  let settle: (err?: Error) => void = () => {};
  const respond = vi.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        settle = (err) => (err ? reject(err) : resolve());
      }),
  );
  return { respond, settle: (err?: Error) => settle(err) };
}

describe("pressEventAnswer", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sends the answer the press makes, and holds it until the server answers", async () => {
    const { respond, settle } = held();
    const pressed = pressEventAnswer(respond, card(), EventResponse.NOT_GOING, "me");
    expect(respond).toHaveBeenCalledWith(expect.objectContaining({ id: "e1" }), EventResponse.NOT_GOING);
    expect(pendingAnswer("e1")).toBe(EventResponse.NOT_GOING);
    settle();
    await pressed;
    expect(pendingAnswer("e1")).toBeNull();
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith("Can't go");
  });

  it("takes the reader's own answer back on a second press", async () => {
    const { respond, settle } = held();
    const pressed = pressEventAnswer(respond, card(), EventResponse.GOING, "me");
    expect(respond).toHaveBeenCalledWith(expect.anything(), EventResponse.UNSPECIFIED);
    settle();
    await pressed;
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith("Answer taken back");
  });

  it("takes no second answer while one is out", async () => {
    const { respond, settle } = held();
    const first = pressEventAnswer(respond, card(), EventResponse.NOT_GOING, "me");
    await pressEventAnswer(respond, card(), EventResponse.GOING, "me");
    expect(respond).toHaveBeenCalledTimes(1);
    settle();
    await first;
  });

  it("lets a refusal through for the caller, holding nothing", async () => {
    const { respond, settle } = held();
    const pressed = pressEventAnswer(respond, card(), EventResponse.NOT_GOING, "me");
    settle(new Error("this event has ended"));
    await expect(pressed).rejects.toThrow("this event has ended");
    expect(pendingAnswer("e1")).toBeNull();
    expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled();
  });
});
