import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { MessageAuthorSchema } from "../gen/stoop/chat/v1/message_pb";
import { PinnedMessageSchema } from "../gen/stoop/chat/v1/pin_pb";
import { pinnedByName } from "./pins";

const by = (displayName: string, username: string) =>
  create(PinnedMessageSchema, {
    pinnedBy: create(MessageAuthorSchema, { displayName, username }),
  });

describe("pinnedByName", () => {
  it("is the display name, else the username", () => {
    expect(pinnedByName(by("June Lee", "june"))).toBe("June Lee");
    expect(pinnedByName(by("", "june"))).toBe("june");
  });

  it("is someone when the server names nobody", () => {
    expect(pinnedByName(create(PinnedMessageSchema, {}))).toBe("someone");
  });
});
