import type { ChannelHeader } from "@stoop/core/channelHeader";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";

// Whether an event may change the people of an open conversation (a
// screen with no space, `spaceId` ""): one of them updated, deactivated
// or reactivated, which turns a one-to-one conversation read-only or live
// again (readOnlyPartner) and changes who a mention may name in a group.
// The server tells a partner who shares a space with them through that
// space's topic, so the event's space ID is not the conversation's: any
// memberUpdated naming one of its people counts. Before the header lands
// the people are not known, so any memberUpdated does.
export function changesConversationPeople(
  event: ServerEvent,
  spaceId: string,
  header: ChannelHeader | null | undefined,
): boolean {
  if (spaceId !== "" || event.payload.case !== "memberUpdated") return false;
  const { userId } = event.payload.value;
  if (!header?.dm) return true;
  return header.dm.participants.some((person) => person.id === userId);
}
