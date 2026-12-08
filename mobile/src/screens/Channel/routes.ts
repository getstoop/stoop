// Where a channel and its threads are pushed: a space's channel under its
// space, a direct message (no space) under /dm, as web's /s/… and /dm/…
// paths are. `focus` opens it at a message, and `focusAt` says which
// ask to that is, for the same message to be gone to again
// (screens/Channel/focusAsk). A voice room's chat is
// shown by the room's own screen, on its Chat side.

export function channelRoute(
  serverId: string,
  spaceId: string,
  channelId: string,
  focus?: string,
  focusAt?: string,
) {
  const at = focus ? { focus, ...(focusAt ? { focusAt } : {}) } : {};
  return spaceId
    ? {
        pathname: "/s/[id]/space/[spaceId]/channel/[channelId]",
        params: { id: serverId, spaceId, channelId, ...at },
      }
    : { pathname: "/s/[id]/dm/[channelId]", params: { id: serverId, channelId, ...at } };
}

export function threadRoute(serverId: string, spaceId: string, channelId: string, rootId: string, focus?: string) {
  const at = focus ? { focus } : {};
  return spaceId
    ? {
        pathname: "/s/[id]/space/[spaceId]/channel/[channelId]/thread/[rootId]",
        params: { id: serverId, spaceId, channelId, rootId, ...at },
      }
    : { pathname: "/s/[id]/dm/[channelId]/thread/[rootId]", params: { id: serverId, channelId, rootId, ...at } };
}

// A space channel's pinned messages, pushed over it.
export function pinsRoute(serverId: string, spaceId: string, channelId: string) {
  return {
    pathname: "/s/[id]/space/[spaceId]/channel/[channelId]/pins",
    params: { id: serverId, spaceId, channelId },
  } as const;
}

// A space's open reports, for its moderators (screens/Reports): from
// the Reports button under the space's name, a report's Activity row and
// its notification.
export function reportsRoute(serverId: string, spaceId: string) {
  return { pathname: "/s/[id]/space/[spaceId]/reports", params: { id: serverId, spaceId } } as const;
}

// A space's events, for everyone in it (screens/Events): from the
// Events button under the space's name.
export function eventsRoute(serverId: string, spaceId: string) {
  return { pathname: "/s/[id]/space/[spaceId]/events", params: { id: serverId, spaceId } } as const;
}

// The server's open reports about people, for its admins
// (screens/UserReports): from the You tab, a person report's Activity
// row and its notification.
export function userReportsRoute(serverId: string) {
  return { pathname: "/s/[id]/user-reports", params: { id: serverId } } as const;
}

// Who is in a space channel, pushed over it.
export function membersRoute(serverId: string, spaceId: string, channelId: string) {
  return {
    pathname: "/s/[id]/space/[spaceId]/channel/[channelId]/members",
    params: { id: serverId, spaceId, channelId },
  } as const;
}

// Who is in a group conversation, pushed over it.
export function peopleRoute(serverId: string, channelId: string) {
  return { pathname: "/s/[id]/dm/[channelId]/people", params: { id: serverId, channelId } } as const;
}

// Someone's profile. `dmId` is the conversation it was opened from: the
// screen right under it, or under the people list between (`overPeople`).
export function profileRoute(serverId: string, userId: string, dmId?: string, overPeople = false) {
  return {
    pathname: "/s/[id]/user/[userId]",
    params: { id: serverId, userId, ...(dmId ? { dmId } : {}), ...(overPeople ? { overPeople: "1" } : {}) },
  } as const;
}

// A voice room; with `focus`, on its Chat side at that message.
export function roomRoute(serverId: string, spaceId: string, channelId: string, focus?: string) {
  const at = focus ? { focus } : {};
  return {
    pathname: "/s/[id]/space/[spaceId]/voice/[channelId]",
    params: { id: serverId, spaceId, channelId, ...at },
  } as const;
}
