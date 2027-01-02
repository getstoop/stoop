import { create } from "@bufbuild/protobuf";
import type { LinkedMessage } from "@stoop/core/shareLinks";
import { ChannelSchema } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { MessageSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type MessageLinkSource, MessageLinksContext } from "./messageLinks";
import { useSpokenPreview } from "./useSpokenPreview";

// The held copies faked: message 3 is Casey's, in #general, and nothing
// else has loaded.
const { useLinkedMessages } = vi.hoisted(() => ({ useLinkedMessages: vi.fn() }));
vi.mock("../../linkedMessages/LinkedMessagesProvider", () => ({ useLinkedMessages }));

const linked = {
  channel: create(ChannelSchema, { id: "2", name: "general" }),
  message: create(MessageSchema, { id: "3", author: { displayName: "Casey Nolan" } }),
};
const HREF = "https://elm.example/s/1/c/2?m=3";
const WORDS = "Casey Nolan in #general";

// What a search result or a pin gives its rows: no way to open a message.
const source: MessageLinkSource = { serverId: "elm", origins: ["https://elm.example"] };

function spokenIn(content: string, value: MessageLinkSource | null = source): string {
  let spoken = "";
  function Row() {
    spoken = useSpokenPreview(content);
    return null;
  }
  renderToStaticMarkup(createElement(MessageLinksContext.Provider, { value }, createElement(Row)));
  return spoken;
}

beforeEach(() => {
  useLinkedMessages.mockReset();
  useLinkedMessages.mockImplementation((_serverId: string, targets: LinkedMessage[]) =>
    targets.map((target) => (target.messageId === "3" ? linked : undefined)),
  );
});

describe("useSpokenPreview", () => {
  it("reads a bare link as who said it and where, in a line, a quote and a list", () => {
    expect(spokenIn(`see ${HREF}`)).toBe(`see ${WORDS}`);
    expect(spokenIn(`> ${HREF}`)).toBe(WORDS);
    expect(spokenIn(`- one\n- ${HREF}`)).toBe(`one ${WORDS}`);
    expect(useLinkedMessages).toHaveBeenCalledWith("elm", [
      expect.objectContaining({ spaceId: "1", channelId: "2", messageId: "3" }),
    ]);
  });

  it("keeps the address of a message that isn't known and of a link elsewhere", () => {
    const content = "https://elm.example/s/1/c/2?m=4 https://oak.example/s/1/c/2?m=3";
    expect(spokenIn(content)).toBe(content);
  });

  it("keeps a link's own words, a code block's text and a spoiler's cover", () => {
    expect(spokenIn(`[this](${HREF}) ||${HREF}||`)).toBe("this spoiler");
    expect(spokenIn(`\`\`\`\n${HREF}\n\`\`\``)).toBe(HREF);
  });

  it("keeps the address on a screen that gives no server", () => {
    expect(spokenIn(HREF, null)).toBe(HREF);
  });
});
