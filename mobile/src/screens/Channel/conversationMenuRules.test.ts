import { create } from "@bufbuild/protobuf";
import { IdentityKind } from "@stoop/gen/stoop/access/v1/access_pb";
import { DirectMessageSchema } from "@stoop/gen/stoop/chat/v1/chat_pb";
import { describe, expect, it } from "vitest";
import {
  answerDue,
  blockConfirm,
  blockLabel,
  blockName,
  conversationAbout,
  conversationMenuRows,
  peopleLabel,
} from "./conversationMenuRules";

const ME = { id: "me", username: "sam", displayName: "Sam Ortiz" };
const JUNE = { id: "june", username: "june", displayName: "June Lee" };
const THEO = { id: "theo", username: "theo", displayName: "Theo Kim" };
const PRIYA = { id: "priya", username: "priya", displayName: "" };

type Person = { id: string; username: string; displayName: string; kind?: IdentityKind; deleted?: boolean };
// As the server sends them: an account it has is a person (or a bot).
const conversation = (...participants: Person[]) =>
  create(DirectMessageSchema, {
    channel: { id: "c1" },
    participants: participants.map((person) => ({ kind: IdentityKind.PERSON, ...person })),
  });

const person = conversation(ME, JUNE);
const group = conversation(ME, JUNE, THEO, PRIYA);
const notes = conversation(ME);

const ONLINE = { online: true, dnd: false, mobile: false };

describe("conversationMenuRows", () => {
  it("offers one person their profile, the close and the block", () => {
    expect(conversationMenuRows(person, "me")).toEqual(["profile", "close", "block"]);
  });

  it("offers no block of an account the server has no record of", () => {
    const unknown = { id: "gone", username: "unknown", displayName: "", kind: IdentityKind.UNSPECIFIED };
    expect(conversationMenuRows(conversation(ME, unknown), "me")).toEqual(["profile", "close"]);
  });

  it("still offers the block of an account its owner deleted", () => {
    const deleted = { ...JUNE, deleted: true };
    expect(conversationMenuRows(conversation(ME, deleted), "me")).toEqual(["profile", "close", "block"]);
  });

  it("offers a group its people and the close, and nobody to block", () => {
    expect(conversationMenuRows(group, "me")).toEqual(["people", "close"]);
  });

  it("offers the reader's own notes the close alone", () => {
    expect(conversationMenuRows(notes, "me")).toEqual(["close"]);
  });
});

describe("conversationAbout", () => {
  it("says one person's presence and pronouns", () => {
    expect(conversationAbout(person, "me", ONLINE, "she/her")).toBe("Online · she/her");
  });

  it("says each presence in the app's words", () => {
    expect(conversationAbout(person, "me", { online: false }, "")).toBe("Offline");
    expect(conversationAbout(person, "me", { online: true, dnd: true, mobile: true }, "")).toBe("Do not disturb");
    expect(conversationAbout(person, "me", { online: true, dnd: false, mobile: true }, "")).toBe("Online on mobile");
  });

  it("leaves out what is not known", () => {
    expect(conversationAbout(person, "me", ONLINE, "")).toBe("Online");
    expect(conversationAbout(person, "me", undefined, " they/them ")).toBe("they/them");
  });

  it("says nothing with nothing known", () => {
    expect(conversationAbout(person, "me", undefined, "")).toBe("");
  });

  it("names everyone in a group, the reader last", () => {
    expect(conversationAbout(group, "me", undefined, "")).toBe("June Lee, Theo Kim, priya and you");
  });

  it("says nothing of a group's presence or pronouns", () => {
    expect(conversationAbout(group, "me", ONLINE, "she/her")).toBe("June Lee, Theo Kim, priya and you");
  });

  it("says nothing over the reader's own notes", () => {
    expect(conversationAbout(notes, "me", ONLINE, "he/him")).toBe("");
  });
});

describe("the block's words", () => {
  it("names the other person, by handle without a display name", () => {
    expect(blockName(person, "me")).toBe("June Lee");
    expect(blockName(conversation(ME, PRIYA), "me")).toBe("priya");
  });

  it("names nobody it does not know", () => {
    expect(blockName(conversation(ME, { id: "gone", username: "", displayName: "" }), "me")).toBe("this person");
  });

  it("labels the row", () => {
    expect(blockLabel("June Lee")).toBe("Block June Lee");
  });

  it("asks first, in web's words, with the groups it hides and where it is undone", () => {
    expect(blockConfirm("June Lee")).toEqual({
      title: "Block June Lee?",
      body: "Their messages in channels are hidden from you, there are no direct messages either way, and no alerts from them. Group conversations with them are hidden too. You can undo this from their profile, or from Blocked people on the You tab.",
      action: "Block",
    });
  });
});

describe("peopleLabel", () => {
  it("says the count with the word", () => {
    expect(peopleLabel(4)).toBe("People, 4");
  });
});

describe("answerDue", () => {
  it("is acted on by the screen that asked, in front", () => {
    expect(answerDue({ forId: "c1", shownId: "c1", focused: true })).toBe("now");
  });

  it("waits under another screen until the reader is back", () => {
    expect(answerDue({ forId: "c1", shownId: "c1", focused: false })).toBe("wait");
  });

  it("is dropped by a screen that shows another conversation by then", () => {
    expect(answerDue({ forId: "c1", shownId: "c2", focused: true })).toBe("drop");
    expect(answerDue({ forId: "c1", shownId: "c2", focused: false })).toBe("drop");
  });
});
