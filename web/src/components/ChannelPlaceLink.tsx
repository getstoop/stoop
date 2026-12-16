import { Link, useRouterState } from "@tanstack/react-router";
import type { MouseEvent, ReactNode } from "react";
import { showsChannel } from "../api/shareLinks";

// A link to a channel or conversation, at a message (?m=) or a thread
// (?t=). When that channel is the one open, at its own address or inside
// Activity, the page stays where it is and only moves to the message, so
// a link followed in Activity keeps Activity.
export function ChannelPlaceLink({
  spaceId,
  channelId,
  search = {},
  className,
  title,
  replace,
  onClick,
  children,
}: {
  spaceId: string;
  channelId: string;
  search?: { m?: string; t?: string };
  className?: string;
  title?: string;
  replace?: boolean;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  children: ReactNode;
}) {
  const here = useRouterState({
    select: (s) => showsChannel(s.location.pathname, spaceId, channelId),
  });
  const props = { className, title, replace, onClick };
  if (here) {
    return (
      <Link
        to="."
        search={(prev) => ({ ...prev, m: search.m, t: search.t })}
        {...props}
      >
        {children}
      </Link>
    );
  }
  return spaceId ? (
    <Link
      to="/s/$spaceId/c/$channelId"
      params={{ spaceId, channelId }}
      search={search}
      {...props}
    >
      {children}
    </Link>
  ) : (
    <Link to="/dm/$channelId" params={{ channelId }} search={search} {...props}>
      {children}
    </Link>
  );
}
