import { type CommandPlace, parseCommand, pickedText } from "@stoop/core/commands";
import { pickReplace } from "@stoop/core/mentionPicks";
import { mentionMembers, mentionQueryAt, withTypedMentions } from "@stoop/core/mentions";
import { openingForm } from "@stoop/core/reminderText";
import type { Member } from "@stoop/gen/stoop/chat/v1/member_pb";
import { describe, expect, it } from "vitest";
import { replaceInField } from "./reminderMentions";

const CASEY = "0a1b2c3d-0000-4000-8000-000000000001";
const casey = { userId: CASEY, username: "casey", displayName: "" } as Member;

describe("the reminder field", () => {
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

});

// What the composer hands the forms (Composer.tsx: the content, through
// withTypedMentions, read by parseCommand or pickedText).
describe("a command from the composer", () => {
  const place: CommandPlace = {
    thread: false,
    canPost: true,
    spaceTextChannel: true,
    opens: ["poll", "when", "remind"],
  };
  const names = { members: mentionMembers([casey]), groups: new Map(), channels: new Map() };
  const pill = `<@u:${CASEY}:casey>`;
  const content = withTypedMentions(`/remind ping ${pill}_ops and @casey`, names);

  it("opens the reminder form with handles shown and the mentions kept", () => {
    const handed = parseCommand(content, place)?.text ?? "";
    expect(handed).toBe(`ping ${pill}_ops and ${pill}`);
    const { form, picked } = openingForm(handed);
    expect(form.text).toBe("ping @casey _ops and @casey");
    expect(form.text).not.toContain("<@");
    expect(picked).toEqual([
      { kind: "person", id: CASEY, handle: "casey" },
      { kind: "person", id: CASEY, handle: "casey" },
    ]);
    expect(withTypedMentions(form.text, names, picked)).toBe(`ping ${pill} _ops and ${pill}`);
    const remind = parseCommand(content, place)?.command;
    expect(remind && openingForm(pickedText(content, remind)).form.text).toBe("ping @casey _ops and @casey");
  });

  it("gives the poll and time poll forms plain words", () => {
    expect(parseCommand(`/poll Lunch with ${pill}?`, place)?.text).toBe("Lunch with @casey?");
    expect(parseCommand(`/when Lunch with ${pill}?`, place)?.text).toBe("Lunch with @casey?");
  });
});
