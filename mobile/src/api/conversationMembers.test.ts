import { create } from "@bufbuild/protobuf";
import { DirectMessageSchema } from "@stoop/gen/stoop/chat/v1/chat_pb";
import { MessageAuthorSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { describe, expect, it } from "vitest";
import { conversationMentionMembers } from "./conversationMembers";

const me = create(MessageAuthorSchema, { id: "me", username: "me" });
const ada = create(MessageAuthorSchema, { id: "ada", username: "ada" });
const away = create(MessageAuthorSchema, { id: "away", username: "alan", deactivated: true });

describe("conversationMentionMembers", () => {
  it("names everyone in the conversation", () => {
    const dm = create(DirectMessageSchema, { participants: [me, ada] });
    expect(conversationMentionMembers(dm).map((member) => member.userId)).toEqual(["me", "ada"]);
  });

  it("leaves out someone whose account is deactivated", () => {
    const dm = create(DirectMessageSchema, { participants: [me, ada, away] });
    expect(conversationMentionMembers(dm).map((member) => member.userId)).toEqual(["me", "ada"]);
  });
});
