import { create } from "@bufbuild/protobuf";
import type { LinkedMessage } from "@stoop/core/shareLinks";
import { type Channel, ChannelSchema } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { type Message, MessageSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { MessageDeletedSchema, type ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The provider and its hook, with only the server's answers and its
// socket faked: which links get their message, and that a link that may
// not is never asked about. It renders with web's react-dom into a stub
// element, as RealtimeProvider's test does.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { answers, socket, loadLinkedChannels, loadLinkedMessage } = vi.hoisted(() => {
  const answers = { channels: new Map<string, Channel[]>(), messages: new Map<string, Message>() };
  return {
    answers,
    socket: { say: (_event: Pick<ServerEvent, "payload">) => {} },
    loadLinkedChannels: vi.fn(async (_origin: string, _token: string, spaceId: string) => answers.channels.get(spaceId) ?? []),
    loadLinkedMessage: vi.fn(
      async (_origin: string, _token: string, target: LinkedMessage) => answers.messages.get(target.messageId) ?? null,
    ),
  };
});
vi.mock("../api/linkedMessages", () => ({ loadLinkedChannels, loadLinkedMessage }));
vi.mock("../api/servers", () => ({ sessionToken: async () => "token" }));
vi.mock("../servers", () => {
  const servers = [{ id: "elm", origin: "https://elm.example", name: "Elm", session: 1 }];
  return { useServers: () => ({ servers }) };
});
vi.mock("../realtime/RealtimeProvider", () => ({
  useServerEvents: (_serverId: string, listener: typeof socket.say) => {
    socket.say = listener;
  },
}));

// react-dom looks for a window as it loads, and for this much of an
// element to render into.
vi.stubGlobal("window", {});
const { default: LinkedMessagesProvider, useLinkedMessages } = await import("./LinkedMessagesProvider");

const ignore = () => {};
const container = {
  nodeType: 1,
  tagName: "DIV",
  addEventListener: ignore,
  removeEventListener: ignore,
  ownerDocument: {
    addEventListener: ignore,
    removeEventListener: ignore,
    defaultView: { document: {}, HTMLIFrameElement: class {} },
  },
} as unknown as Element;

const link = (channelId: string, messageId: string, spaceId = "s1"): LinkedMessage => ({
  spaceId,
  channelId,
  messageId,
  threadRootId: "",
});

let root: Root;
let result: ReturnType<typeof useLinkedMessages>;
function Links({ targets }: { targets: LinkedMessage[] }) {
  result = useLinkedMessages("elm", targets);
  return null;
}
const show = (targets: LinkedMessage[]) =>
  act(async () => root.render(createElement(LinkedMessagesProvider, null, createElement(Links, { targets }))));
// Each link's message, by ID.
const shown = () => result.map((linked) => linked?.message.id);
const asked = () => loadLinkedMessage.mock.calls.map(([, , target]) => target.messageId);

beforeEach(() => {
  vi.clearAllMocks();
  answers.channels = new Map([
    ["s1", [create(ChannelSchema, { id: "open" }), create(ChannelSchema, { id: "closed", private: true })]],
  ]);
  answers.messages = new Map(
    ["m1", "m2", "secret"].map((id) => [id, create(MessageSchema, { id })]),
  );
  answers.messages.set("gone", create(MessageSchema, { id: "gone", deleted: true }));
  root = createRoot(container);
});
afterEach(() => act(async () => root.unmount()));

describe("useLinkedMessages", () => {
  it("gives a message in a listed channel, with its channel", async () => {
    await show([link("open", "m1")]);
    expect(shown()).toEqual(["m1"]);
    expect(result[0]?.channel.id).toBe("open");
  });

  it("gives nothing for a private channel, one not listed or a space the reader isn't in, and never asks", async () => {
    await show([link("closed", "secret"), link("unlisted", "secret"), link("open", "secret", "s2")]);
    expect(shown()).toEqual([undefined, undefined, undefined]);
    expect(asked()).toEqual([]);
  });

  it("gives nothing for a message deleted or not found", async () => {
    await show([link("open", "gone"), link("open", "nowhere")]);
    expect(shown()).toEqual([undefined, undefined]);
  });

  it("lets go of a message deleted while it shows", async () => {
    await show([link("open", "m1")]);
    answers.messages.delete("m1");
    await act(async () =>
      socket.say({ payload: { case: "messageDeleted", value: create(MessageDeletedSchema, { messageId: "m1" }) } }),
    );
    expect(shown()).toEqual([undefined]);
  });

  it("answers each link in its place, asking once for one message linked twice", async () => {
    await show([link("open", "m2"), link("closed", "secret"), link("open", "m1"), link("open", "m2")]);
    expect(shown()).toEqual(["m2", undefined, "m1", "m2"]);
    expect(asked()).toEqual(["m2", "m1"]);
    expect(loadLinkedChannels).toHaveBeenCalledTimes(1);
  });

  it("follows the links as their number changes", async () => {
    await show([link("open", "m1")]);
    await show([link("closed", "secret"), link("open", "m1"), link("open", "m2")]);
    expect(shown()).toEqual([undefined, "m1", "m2"]);
    await show([link("open", "m2")]);
    expect(shown()).toEqual(["m2"]);
    await show([]);
    expect(shown()).toEqual([]);
    expect(asked()).toEqual(["m1", "m2"]);
  });
});
