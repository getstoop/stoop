import { useDirectMessages } from "../../api/dms";
import { useMe } from "../../api/queries";
import { dmTitle } from "../../core/dms";

// A conversation's place: "Direct message" and who it is with, as its
// row in Direct messages is titled. What a card names its place by when
// its title is something else (a thread's root, a reaction's reactors).
export function DirectMessagePlace({ channelId }: { channelId: string }) {
  const { data: me } = useMe();
  const { data: dms } = useDirectMessages();
  const dm = dms?.find((d) => d.channel?.id === channelId);
  return <>Direct message{dm && ` · ${dmTitle(dm, me?.id)}`}</>;
}
