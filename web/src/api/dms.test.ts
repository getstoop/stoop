import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import type { DirectMessage } from "../gen/stoop/chat/v1/chat_pb";
import type { MessageAuthor } from "../gen/stoop/chat/v1/message_pb";
import {
  patchDirectMessage,
  refetchIfPreviewBehind,
  refetchIfPreviewShows,
} from "./dms";

// This module reaches ./clients, which builds its transport from
// location.origin at import time; the node environment has no location.
vi.hoisted(() => {
  (globalThis as { location?: unknown }).location = new URL(
    "http://localhost/",
  );
});

const author = (
  id: string,
  username: string,
  displayName = "",
): MessageAuthor => ({ id, username, displayName }) as MessageAuthor;

const channel = (id: string, lastMessageId = ""): Channel =>
  ({ id, lastMessageId, lastReadMessageId: "", unreadCount: 0 }) as Channel;

const dm = (c: Channel, participants: MessageAuthor[] = []): DirectMessage =>
  ({ channel: c, participants }) as unknown as DirectMessage;

const casey = author("u1", "casey", "Casey");
const ada = author("u2", "ada", "Ada W.");
const bea = author("u3", "bea");

describe("patchDirectMessage", () => {
  const list = () => [
    dm(channel("ada", "05"), [casey, ada]),
    dm(channel("bea", "03"), [casey, bea]),
  ];

  it("patches only the named conversation", () => {
    const qc = new QueryClient();
    qc.setQueryData(["dms"], list());
    patchDirectMessage(qc, "ada", () => ({ unreadCount: 4 }));
    const dms = qc.getQueryData<DirectMessage[]>(["dms"]);
    expect(dms?.map((d) => d.channel?.unreadCount)).toEqual([4, 0]);
  });

  it("passes the current channel to the patch", () => {
    const qc = new QueryClient();
    qc.setQueryData(["dms"], list());
    patchDirectMessage(qc, "ada", (c) => ({
      lastReadMessageId: c.lastMessageId,
    }));
    expect(
      qc.getQueryData<DirectMessage[]>(["dms"])?.[0].channel?.lastReadMessageId,
    ).toBe("05");
  });

  it("keeps the rest of the channel record", () => {
    const qc = new QueryClient();
    qc.setQueryData(["dms"], list());
    patchDirectMessage(qc, "ada", () => ({ unreadCount: 1 }));
    expect(qc.getQueryData<DirectMessage[]>(["dms"])?.[0]).toMatchObject({
      channel: { id: "ada", lastMessageId: "05" },
      participants: [casey, ada],
    });
  });

  // Newest message first: a new message in the quieter conversation moves
  // it to the top, which is the order the server lists them in.
  it("re-sorts the list on the newest message", () => {
    const qc = new QueryClient();
    qc.setQueryData(["dms"], list());
    patchDirectMessage(qc, "bea", () => ({ lastMessageId: "09" }));
    expect(
      qc.getQueryData<DirectMessage[]>(["dms"])?.map((d) => d.channel?.id),
    ).toEqual(["bea", "ada"]);
  });

  it("sorts a conversation with no messages last", () => {
    const qc = new QueryClient();
    qc.setQueryData(["dms"], [dm(channel("cal")), ...list()]);
    patchDirectMessage(qc, "cal", () => ({ unreadCount: 0 }));
    expect(
      qc.getQueryData<DirectMessage[]>(["dms"])?.map((d) => d.channel?.id),
    ).toEqual(["ada", "bea", "cal"]);
  });

  it("leaves an unloaded list alone", () => {
    const qc = new QueryClient();
    patchDirectMessage(qc, "ada", () => ({ unreadCount: 1 }));
    expect(qc.getQueryData(["dms"])).toBeUndefined();
  });

  it("leaves a loaded list alone when the conversation isn't in it", () => {
    const qc = new QueryClient();
    qc.setQueryData(["dms"], list());
    patchDirectMessage(qc, "cal", () => ({ unreadCount: 9 }));
    expect(
      qc.getQueryData<DirectMessage[]>(["dms"])?.map((d) => d.channel?.id),
    ).toEqual(["ada", "bea"]);
  });
});

describe("refreshing a conversation's preview", () => {
  // Ada's conversation's newest message is 05; its preview shows `shown`.
  const loaded = (shown?: string) => {
    const qc = new QueryClient();
    const ada = dm(channel("ada", "05"), [casey, author("u2", "ada")]);
    qc.setQueryData(
      ["dms"],
      [shown ? { ...ada, lastMessage: { messageId: shown } } : ada],
    );
    const asked = vi.spyOn(qc, "invalidateQueries");
    return { qc, asked };
  };

  it("asks again when the preview is behind the newest message", () => {
    const { qc, asked } = loaded("03");
    refetchIfPreviewBehind(qc, "ada");
    expect(asked).toHaveBeenCalledWith({ queryKey: ["dms"] });
  });

  it("asks again when there is a newest message and no preview", () => {
    const { qc, asked } = loaded();
    refetchIfPreviewBehind(qc, "ada");
    expect(asked).toHaveBeenCalledOnce();
  });

  it("does not ask when the preview is current", () => {
    const { qc, asked } = loaded("05");
    refetchIfPreviewBehind(qc, "ada");
    expect(asked).not.toHaveBeenCalled();
  });

  it("does not ask about a conversation it does not hold", () => {
    const { qc, asked } = loaded("03");
    refetchIfPreviewBehind(qc, "cal");
    expect(asked).not.toHaveBeenCalled();
  });

  it("asks again when the message changed is the one shown", () => {
    const { qc, asked } = loaded("05");
    refetchIfPreviewShows(qc, "ada", "05");
    expect(asked).toHaveBeenCalledOnce();
  });

  it("does not ask when an older message changed", () => {
    const { qc, asked } = loaded("05");
    refetchIfPreviewShows(qc, "ada", "02");
    expect(asked).not.toHaveBeenCalled();
  });
});
