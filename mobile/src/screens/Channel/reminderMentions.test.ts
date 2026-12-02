import { pickReplace } from "@stoop/core/mentionPicks";
import { mentionQueryAt } from "@stoop/core/mentions";
import type { Member } from "@stoop/gen/stoop/chat/v1/member_pb";
import { describe, expect, it } from "vitest";
import { insideCodeOrSpoiler, openingForm, replaceInField } from "./reminderMentions";

const CASEY = "0a1b2c3d-0000-4000-8000-000000000001";
const GARDEN = "0a1b2c3d-0000-4000-8000-000000000004";
const casey = { userId: CASEY, username: "casey", displayName: "" } as Member;

describe("the reminder field", () => {
  it("opens from a text with tokens as their words, the mentions kept", () => {
    const opened = openingForm(`Water <#${GARDEN}:garden> with <@u:${CASEY}:casey>`);
    expect(opened.form.text).toBe("Water #garden with @casey");
    expect(opened.picked).toEqual([
      { kind: "channel", id: GARDEN, handle: "garden" },
      { kind: "person", id: CASEY, handle: "casey" },
    ]);
  });

  it("puts a pick from the list in place of the query, the caret after it", () => {
    const before = "ask @ca";
    const query = mentionQueryAt(before, before.length);
    const edit = pickReplace(before, query?.start ?? 0, { kind: "member", member: casey });
    expect(replaceInField(before, before.length, edit)).toEqual({ words: "ask @casey ", caret: 11 });
    // A space already after the caret is not doubled.
    expect(replaceInField(`${before} about it`, before.length, edit)).toEqual({
      words: "ask @casey about it",
      caret: 10,
    });
  });

  it("offers no list after an unclosed backtick or spoiler marker", () => {
    expect(insideCodeOrSpoiler("code `@ca")).toBe(true);
    expect(insideCodeOrSpoiler("see ||@ca")).toBe(true);
    expect(insideCodeOrSpoiler("code `x` then @ca")).toBe(false);
    expect(insideCodeOrSpoiler("ask @ca")).toBe(false);
  });
});
