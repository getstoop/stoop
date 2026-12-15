import { describe, expect, it } from "vitest";
import type { Group } from "../gen/stoop/chat/v1/group_pb";
import type { Member } from "../gen/stoop/chat/v1/member_pb";
import { type CommandPlace, parseCommand } from "./commands";
import { mentionGroups, mentionMembers, withTypedMentions } from "./mentions";
import { insideCodeOrSpoiler, openingForm } from "./reminderText";

const SAM = "11111111-1111-4111-8111-111111111111";
const DESIGN = "22222222-2222-4222-8222-222222222222";
const none = { members: new Map(), groups: new Map(), channels: new Map() };

describe("openingForm", () => {
  it("shows the composer's tokens as handles and keeps them as picked", () => {
    const { form, picked } = openingForm(
      `  ping <@u:${SAM}:sam> and <@g:${DESIGN}:design>  `,
    );
    expect(form.text).toBe("ping @sam and @design");
    expect(picked).toEqual([
      { kind: "person", id: SAM, handle: "sam" },
      { kind: "group", id: DESIGN, handle: "design" },
    ]);
    // Set writes them back as they were, names loaded or not.
    expect(withTypedMentions(form.text, none, picked)).toBe(
      `ping <@u:${SAM}:sam> and <@g:${DESIGN}:design>`,
    );
  });

  it("keeps a custom emoji, and never lets one stand for a person", () => {
    const party = "<%33333333-3333-4333-8333-333333333333:sam>";
    const { form, picked } = openingForm(`${party} done, ping @sam`);
    expect(form.text).toBe(":sam: done, ping @sam");
    const sam = mentionMembers([{ userId: SAM, username: "sam" } as Member]);
    expect(
      withTypedMentions(form.text, { ...none, members: sam }, picked),
    ).toBe(`${party} done, ping <@u:${SAM}:sam>`);
  });

  it("keeps a mention apart from a word right after it", () => {
    const { form, picked } = openingForm(`ping <@u:${SAM}:sam>_ops now`);
    expect(form.text).toBe("ping @sam _ops now");
    expect(withTypedMentions(form.text, none, picked)).toBe(
      `ping <@u:${SAM}:sam> _ops now`,
    );
  });

  it("keeps two mentions side by side apart", () => {
    const pair = `<@u:${SAM}:sam><@g:${DESIGN}:design>`;
    const { form, picked } = openingForm(pair);
    expect(form.text).toBe("@sam @design");
    expect(withTypedMentions(form.text, none, picked)).toBe(
      `<@u:${SAM}:sam> <@g:${DESIGN}:design>`,
    );
  });

  it("keeps a mention apart from a word right before it", () => {
    const { form, picked } = openingForm(`Call<@u:${SAM}:sam>`);
    expect(form.text).toBe("Call @sam");
    expect(withTypedMentions(form.text, none, picked)).toBe(
      `Call <@u:${SAM}:sam>`,
    );
  });

  it("sends the group a /remind pill named, though a person shares its handle", () => {
    const place: CommandPlace = {
      thread: false,
      canPost: true,
      spaceTextChannel: true,
      opens: ["remind"],
    };
    const PERSON = "33333333-3333-4333-8333-333333333333";
    const names = {
      members: mentionMembers([
        { userId: PERSON, username: "design", displayName: "" } as Member,
      ]),
      groups: mentionGroups([
        { id: DESIGN, handle: "design", name: "Design" } as Group,
      ]),
      channels: new Map(),
    };
    const parsed = parseCommand(`/remind ask <@g:${DESIGN}:design>_now`, place);
    const { form, picked } = openingForm(parsed?.text ?? "");
    expect(form.text).toBe("ask @design _now");
    expect(withTypedMentions(form.text, names, picked)).toBe(
      `ask <@g:${DESIGN}:design> _now`,
    );
  });

  it("opens empty with nothing picked", () => {
    expect(openingForm("")).toMatchObject({ form: { text: "" }, picked: [] });
  });
});

describe("insideCodeOrSpoiler", () => {
  it("is in code or a spoiler still open", () => {
    expect(insideCodeOrSpoiler("see `@sa")).toBe(true);
    expect(insideCodeOrSpoiler("see ||@sa")).toBe(true);
    expect(insideCodeOrSpoiler("see `x` and @sa")).toBe(false);
    expect(insideCodeOrSpoiler("see ||x|| and @sa")).toBe(false);
  });

  it("takes no marker from code or an escape", () => {
    expect(insideCodeOrSpoiler("Check `||` with @sa")).toBe(false);
    expect(insideCodeOrSpoiler("a \\` b @sa")).toBe(false);
    expect(insideCodeOrSpoiler("a \\|| b @sa")).toBe(false);
    expect(insideCodeOrSpoiler("Compare a || b with @sa")).toBe(false);
    expect(insideCodeOrSpoiler("||secret || @sa")).toBe(true);
  });
});
