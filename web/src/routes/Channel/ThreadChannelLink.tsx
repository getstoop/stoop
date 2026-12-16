import { Link, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { showsChannel } from "../../api/shareLinks";
import { useNarrowScreen } from "../../hooks/useNarrowScreen";
import { useSidePanelStore } from "../../stores/sidePanel";

// Where a thread lives, in its header: opens that channel on the thread's
// root. A narrow screen has the panel over the page, so the panel closes
// and the channel takes the history entry the panel added.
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
  const onClick = () => {
    if (narrow) close();
  };
  // The channel open now (at its own address or inside Activity) stays
  // where it is and moves to the root.
  const here = useRouterState({
    select: (s) => showsChannel(s.location.pathname, spaceId, channelId),
  });
  if (here) {
    return (
      <Link
        className="thread-channel-link"
        to="."
        search={(prev) => ({ ...prev, m: rootId })}
        replace={narrow}
        onClick={onClick}
      >
        {label}
      </Link>
    );
  }
  return spaceId ? (
    <Link
      className="thread-channel-link"
      to="/s/$spaceId/c/$channelId"
      params={{ spaceId, channelId }}
      search={{ m: rootId }}
      replace={narrow}
      onClick={onClick}
    >
      {label}
    </Link>
  ) : (
    <Link
      className="thread-channel-link"
      to="/dm/$channelId"
      params={{ channelId }}
      search={{ m: rootId }}
      replace={narrow}
      onClick={onClick}
    >
      {label}
    </Link>
  );
}
