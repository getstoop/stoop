import { create } from "@bufbuild/protobuf";
import type { ChannelLog } from "@stoop/core/channelLog";
import { Permission } from "@stoop/gen/stoop/access/v1/access_pb";
import { type Message, MessageSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { SpaceSchema } from "@stoop/gen/stoop/chat/v1/space_pb";
import { describe, expect, it } from "vitest";
import { logWhileDeleting, mayDeleteThread, rootStands } from "./deleteThread";

const ROOT = "m-root";
const root = create(MessageSchema, { id: ROOT, thread: { replyCount: 2 } });
const reply = create(MessageSchema, { id: "m-reply", threadRootId: ROOT });
const moderated = create(SpaceSchema, { myPermissions: [Permission.MESSAGES_MODERATE] });
const joined = create(SpaceSchema, { myPermissions: [Permission.CHANNELS_MANAGE] });

describe("mayDeleteThread", () => {
  it("is a moderator's, on the thread's first message", () => {
    expect(mayDeleteThread({ message: root, rootId: ROOT, space: moderated })).toBe(true);
  });

  it("is offered on a first message nobody has replied to yet", () => {
    const bare = create(MessageSchema, { id: ROOT });
    expect(mayDeleteThread({ message: bare, rootId: ROOT, space: moderated })).toBe(true);
  });

  it("is not for someone who can't moderate messages there", () => {
    expect(mayDeleteThread({ message: root, rootId: ROOT, space: joined })).toBe(false);
  });

  it("is never offered in a direct message", () => {
    expect(mayDeleteThread({ message: root, rootId: ROOT, space: undefined })).toBe(false);
  });

  it("is not on a reply's menu, also sent to the channel or not", () => {
    expect(mayDeleteThread({ message: reply, rootId: ROOT, space: moderated })).toBe(false);
    const alsoSent = create(MessageSchema, { id: "m-also", threadRootId: ROOT, inChannel: true });
    expect(mayDeleteThread({ message: alsoSent, rootId: ROOT, space: moderated })).toBe(false);
  });

  it("is not on the same message's menu in the channel's list", () => {
    expect(mayDeleteThread({ message: root, rootId: undefined, space: moderated })).toBe(false);
  });
});

const logOf = (...rows: Message[]) => ({ rows: new Map(rows.map((row) => [row.id, row])) }) as unknown as ChannelLog;

describe("rootStands", () => {
  it("holds for a live root, a placeholder over replies, and a root not held yet", () => {
    expect(rootStands(logOf(root), ROOT)).toBe(true);
    const placeholder = create(MessageSchema, { id: ROOT, deleted: true, thread: { replyCount: 1 } });
    expect(rootStands(logOf(placeholder), ROOT)).toBe(true);
    expect(rootStands(logOf(), ROOT)).toBe(true);
  });

  it("fails once the root is a tombstone with no replies", () => {
    expect(rootStands(logOf(create(MessageSchema, { id: ROOT, deleted: true })), ROOT)).toBe(false);
  });
});

describe("logWhileDeleting", () => {
  const standing = logOf(root, reply);
  const gone = logOf(create(MessageSchema, { id: ROOT, deleted: true }), reply);

  it("keeps the thread as it stood once this screen's own delete has taken the root", () => {
    expect(logWhileDeleting({ live: gone, standing, rootId: ROOT, deleting: true })).toBe(standing);
  });

  it("follows the live log while the root still stands, delete out or not", () => {
    const newer = logOf(root, reply, create(MessageSchema, { id: "m-new", threadRootId: ROOT }));
    expect(logWhileDeleting({ live: newer, standing, rootId: ROOT, deleting: true })).toBe(newer);
    expect(logWhileDeleting({ live: newer, standing, rootId: ROOT, deleting: false })).toBe(newer);
  });

  it("shows a thread someone else deleted as gone", () => {
    expect(logWhileDeleting({ live: gone, standing, rootId: ROOT, deleting: false })).toBe(gone);
  });

  it("has only the live log when the root never stood here", () => {
    expect(logWhileDeleting({ live: gone, standing: undefined, rootId: ROOT, deleting: true })).toBe(gone);
  });
});
