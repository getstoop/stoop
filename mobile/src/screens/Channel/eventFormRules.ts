import { Code, ConnectError } from "@connectrpc/connect";
import { type EventField, type EventForm, type EventProblem, eventFieldOf } from "@stoop/core/eventForm";
import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { errorText, fieldOf, unreached } from "../../api/errors";

// The event form's own choices on mobile (EventForm), beside the rules
// both apps share (core/eventForm, core/eventEdit): when a problem is
// said, the voice room a form starts on, who will see the event, and
// what a refusal says where.

// A problem said as soon as it is there, as web's form says them. The
// rest (a field left empty, a link that is not one yet) wait until the
// field is left or a submit is tried, so typing is not met with an error
// at its first letter.
const AT_ONCE = new Set<EventProblem>(["long", "control", "direction", "past", "overWithoutEnd"]);

export function problemShown(problem: EventProblem, seen: { tried: boolean; visited: boolean }): boolean {
  return seen.tried || seen.visited || AT_ONCE.has(problem);
}

// A form on Voice room with no room chosen: the first room the event may
// use; with none to use, a new form goes to In person instead, while an
// edit stays where it is and asks for a room (`moveOn` false). The same
// form when there is nothing to do.
export function withRoomChosen(form: EventForm, firstRoom: string | undefined, moveOn: boolean): EventForm {
  if (form.placeKind !== "voice" || form.voiceChannelId !== "") return form;
  if (firstRoom) return { ...form, voiceChannelId: firstRoom };
  return moveOn ? { ...form, placeKind: "address" } : form;
}

// Who will see the event, read from the channel as the server reads it
// each time: the whole space for a public channel, its members for a
// private one.
export function whoSeesEvent(channel: Channel, spaceName: string): string {
  return channel.private
    ? `Only members of #${channel.name} can see this event, because it is a private channel.`
    : `Everyone in ${spaceName || "this space"} can see this event, because #${channel.name} is a public channel.`;
}

// Where a refusal is said: under the field the server named, in its own
// words as a sentence, or over the main button, after `lead` ("Couldn't
// create the event"). A server that has no such call yet (added before
// it carried events, so not checked again) needs an update; a server not
// reached is asked again.
export type EventRefusal = { field: EventField; text: string } | { field: null; text: string };

export function eventRefusal(err: unknown, lead: string): EventRefusal {
  if (err instanceof ConnectError && err.code === Code.Unimplemented) {
    return { field: null, text: "This server needs an update first." };
  }
  const named = fieldOf(err);
  const field = named ? eventFieldOf(named) : null;
  const said = unreached(err) ? "" : sentence(errorText(err));
  if (field && said) return { field, text: said };
  return { field: null, text: said ? `${lead}. ${said}` : `${lead}. Try again.` };
}

// What a refusal that came after the sheet had gone says, under its lead
// over the composer: the server's own words, or that it needs an update.
export function lateRefusalText(err: unknown): string {
  if (err instanceof ConnectError && err.code === Code.Unimplemented) return "This server needs an update first.";
  return errorText(err);
}

// The server's words as a sentence: a capital first, a full stop last.
function sentence(said: string): string {
  const trimmed = said.trim();
  if (!trimmed) return "";
  const capital = trimmed[0].toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}
