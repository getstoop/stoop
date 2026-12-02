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

  // What the list would be open for after the pick: the query before
  // the caret, if any.
  const queryAfter = ({ words, caret }: { words: string; caret: number }) => mentionQueryAt(words.slice(0, caret), caret);
  const pickCasey = (before: string) =>
    pickReplace(before, mentionQueryAt(before, before.length)?.start ?? 0, { kind: "member", member: casey });

  it("puts a pick at the end in place of the query, the caret after its space", () => {
    const picked = replaceInField("ask @ca", 7, pickCasey("ask @ca"));
    expect(picked).toEqual({ words: "ask @casey ", caret: 11 });
    expect(queryAfter(picked)).toBeNull();
  });

  it("uses the space already there, the caret after it", () => {
    const picked = replaceInField("ask @ca about it", 7, pickCasey("ask @ca"));
    expect(picked).toEqual({ words: "ask @casey about it", caret: 11 });
    expect(queryAfter(picked)).toBeNull();
  });

  it("leaves the words as they are for a handle already typed in full", () => {
    const picked = replaceInField("ask @casey about it", 10, pickCasey("ask @casey"));
    expect(picked).toEqual({ words: "ask @casey about it", caret: 11 });
    expect(queryAfter(picked)).toBeNull();
  });

  it("puts @channel in as words, without doubling a space", () => {
    const everyone = { kind: "member" as const, member: { userId: "channel", username: "channel" } as Member };
    expect(replaceInField("hey @ch", 7, pickReplace("hey @ch", 4, everyone))).toEqual({
      words: "hey @channel ",
      caret: 13,
    });
    expect(replaceInField("hey @ch now", 7, pickReplace("hey @ch", 4, everyone))).toEqual({
      words: "hey @channel now",
      caret: 13,
    });
  });

  it("offers no list after an unclosed backtick or spoiler marker", () => {
    expect(insideCodeOrSpoiler("code `@ca")).toBe(true);
    expect(insideCodeOrSpoiler("see ||@ca")).toBe(true);
    expect(insideCodeOrSpoiler("code `x` then @ca")).toBe(false);
    expect(insideCodeOrSpoiler("ask @ca")).toBe(false);
    // No marker in code or after an escape.
    expect(insideCodeOrSpoiler("Check `||` with @ca")).toBe(false);
    expect(insideCodeOrSpoiler("a \\` b @ca")).toBe(false);
    expect(insideCodeOrSpoiler("a \\|| b @ca")).toBe(false);
  });

  it("keeps an opening mention apart from a word right after it", () => {
    const opened = openingForm(`ping <@u:${CASEY}:casey>_ops now`);
    expect(opened.form.text).toBe("ping @casey _ops now");
  });
});
