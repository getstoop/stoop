import type { MessageAuthor } from "../gen/stoop/chat/v1/message_pb";
import type { Reaction } from "../gen/stoop/chat/v1/reaction_pb";
import { personName } from "./dms";

// What a card of Activity's Reactions tab says, on web and on the
// phone: who reacted and which emoji it shows.

// How many emoji a card shows before "+N".
export const REACTION_CHIPS = 6;

// Who reacted, as a group conversation is titled (dms.ts dmTitle):
// "Rosa", "Rosa and Theo", "Rosa, Theo and Dev", "Rosa, Theo and 12
// others". The server sends the newest three reactors and how many
// there are. Split so the card can cut the names short and never the
// count: `names` is everyone named, `others` " and 12 others" or "".
export function reactorsLine(
  reactors: MessageAuthor[],
  count: number,
): { names: string; others: string } {
  const names = reactors.slice(0, 2).map((p) => personName(p) || "Someone");
  if (names.length === 0) return { names: "Someone", others: "" };
  const rest = Math.max(count, names.length) - names.length;
  if (rest === 0) return { names: names.join(" and "), others: "" };
  if (rest === 1 && reactors[2]) {
    return {
      names: `${names.join(", ")} and ${personName(reactors[2]) || "Someone"}`,
      others: "",
    };
  }
  return {
    names: names.join(", "),
    others: ` and ${rest === 1 ? "1 other" : `${rest} others`}`,
  };
}

// The chips a card shows: the first six emoji (the server sends the
// most used first) and how many more kinds there are, for the "+N" chip.
export function reactionChips(reactions: Reaction[]): {
  shown: Reaction[];
  more: number;
} {
  return {
    shown: reactions.slice(0, REACTION_CHIPS),
    more: Math.max(0, reactions.length - REACTION_CHIPS),
  };
}
