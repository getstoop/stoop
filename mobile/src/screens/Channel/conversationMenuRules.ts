import { dmIsGroup, dmIsNotes, dmOther, dmOthers, personName } from "@stoop/core/dms";
import { presenceLabel } from "@stoop/core/presence";
import { IdentityKind } from "@stoop/gen/stoop/access/v1/access_pb";
import type { DirectMessage } from "@stoop/gen/stoop/chat/v1/chat_pb";

// The rules of a conversation's title menu (ConversationTitleMenu): what
// it offers one person, a group and the reader's own notes, what it
// says, and when the screen leaves after a conversation has gone.

// The rows under the menu's two buttons, in order. Mute and Copy link
// are in every conversation's menu, as in its row's on the Messages
// tab; Search and pins never are (a conversation has no space).
export type ConversationMenuRow = "profile" | "people" | "close" | "block";

export function conversationMenuRows(dm: DirectMessage, meId: string | undefined): ConversationMenuRow[] {
  // The reader's own notes close as any conversation does (the Messages
  // tab's menu offers it), with nobody to look up or block.
  if (dmIsNotes(dm)) return ["close"];
  if (dmIsGroup(dm)) return ["people", "close"];
  return canBlock(dm, meId) ? ["profile", "close", "block"] : ["profile", "close"];
}

// Whether the other person in a 1:1 is an account the server still
// has. One it has no record of comes named "unknown" with no kind, and
// BlockUser answers that there is no such user, so no Block is drawn.
// A deleted account is still a record (marked `deleted`, its handle
// kept) and can be blocked.
function canBlock(dm: DirectMessage, meId: string | undefined): boolean {
  const other = dmOther(dm, meId);
  return !!other && other.id !== "" && other.id !== meId && other.kind !== IdentityKind.UNSPECIFIED;
}

// What is known of someone's presence, as usePresence gives it.
type Presence = { online: boolean; dnd?: boolean; mobile?: boolean };

// The muted line over the buttons. One person: their presence in words
// (core/presence, as the title's dot is named) and their pronouns, each
// only when known. A group: everyone in it by name. Notes: nothing, the
// title has said it. Empty when there is nothing to say.
export function conversationAbout(
  dm: DirectMessage,
  meId: string | undefined,
  presence: Presence | undefined,
  pronouns: string,
): string {
  if (dmIsNotes(dm)) return "";
  if (dmIsGroup(dm)) return groupPeople(dm, meId);
  const words = presence ? presenceLabel(presence.online, presence.dnd, presence.mobile) : "";
  const said = words.charAt(0).toUpperCase() + words.slice(1);
  return [said, pronouns.trim()].filter(Boolean).join(" · ");
}

// A group's people in full, the reader last: "June Lee, Theo Kim and
// you". The title names two and counts the rest.
function groupPeople(dm: DirectMessage, meId: string | undefined): string {
  const names = dmOthers(dm, meId).map(personName).filter(Boolean);
  if (names.length === 0) return "";
  return `${names.join(", ")} and you`;
}

// Who a 1:1's Block row and its confirm name.
export function blockName(dm: DirectMessage, meId: string | undefined): string {
  return personName(dmOther(dm, meId)) || "this person";
}

export const blockLabel = (name: string): string => `Block ${name}`;

// The confirm before a block, web's (components/UserCard) but for the
// groups it hides and where a block is undone: here that is the
// person's profile, or Blocked people on the You tab
// (screens/BlockedPeople), whose own line its first sentence is.
export function blockConfirm(name: string): { title: string; body: string; action: string } {
  return {
    title: `Block ${name}?`,
    body: "Their messages in channels are hidden from you, there are no direct messages either way, and no alerts from them. Group conversations with them are hidden too. You can undo this from their profile, or from Blocked people on the You tab.",
    action: "Block",
  };
}

// What a screen reader calls the People row, which shows the count
// beside the word.
export const peopleLabel = (count: number): string => `People, ${count}`;

// What becomes of the server's answer to a close or a block, asked for
// the conversation `forId` (its channel's), on a screen that now shows
// `shownId`: acted on (the screen goes back, or says the refusal) only
// while it still shows that conversation and is the screen in front.
// Under another screen it waits for the reader to be back, so the
// screen that goes is never another one, and a refusal isn't said
// unseen; on another conversation by then it is dropped.
export function answerDue({
  forId,
  shownId,
  focused,
}: {
  forId: string;
  shownId: string;
  focused: boolean;
}): "now" | "wait" | "drop" {
  if (forId !== shownId) return "drop";
  return focused ? "now" : "wait";
}
