import type { ReactNode } from "react";
import { ChannelPlaceLink } from "../../components/ChannelPlaceLink";
import { useNarrowScreen } from "../../hooks/useNarrowScreen";
import { useSidePanelStore } from "../../stores/sidePanel";

// Where a thread lives, in its header: opens that channel on the thread's
// root (staying in Activity when it is the channel open there). A narrow
// screen has the panel over the page, so the panel closes and the channel
// takes the history entry the panel added.
export function ThreadChannelLink({
  spaceId,
  channelId,
  rootId,
  label,
}: {
  spaceId: string;
  channelId: string;
  rootId: string;
  label: ReactNode;
}) {
  const close = useSidePanelStore((s) => s.close);
  const narrow = useNarrowScreen();
  return (
    <ChannelPlaceLink
      className="thread-channel-link"
      spaceId={spaceId}
      channelId={channelId}
      search={{ m: rootId }}
      replace={narrow}
      onClick={() => {
        if (narrow) close();
      }}
    >
      {label}
    </ChannelPlaceLink>
  );
}
