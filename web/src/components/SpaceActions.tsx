import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { chatClient } from "../api/clients";
import { errorText } from "../api/errors";
import { useMe } from "../api/queries";
import { useEvents } from "../api/scheduledEvents";
import {
  copyShareLink,
  shareOrigin,
  shareUrl,
  spacePath,
} from "../api/shareLinks";
import { patchList } from "../api/stale";
import { eventsComingUp, liveGoingCards } from "../core/eventList";
import {
  canCreateInvites,
  canDeleteAnyMessage,
  canManageChannels,
} from "../core/permissions";
import { scheduledEventOf } from "../core/scheduledEvents";
import { badgeCount } from "../core/unreads";
import type { Message } from "../gen/stoop/chat/v1/message_pb";
import type { Space } from "../gen/stoop/chat/v1/space_pb";
import { useMinuteClock } from "../hooks/useMinuteClock";
import { notice } from "../stores/dialogs";
import { useLayoutStore } from "../stores/layout";
import {
  BellIcon,
  BellOffIcon,
  CheckIcon,
  EventIcon,
  FlagIcon,
  LinkIcon,
  PersonAddIcon,
} from "./Icons";
import { Tooltip } from "./Tooltip";

// As long as a menu's "Copied!" stays up.
const COPIED_MS = 900;

// An event's title as its card shows it.
const eventTitle = (card: Message | undefined): string =>
  card ? scheduledEventOf(card)?.title || card.content : "";

// The row of icon buttons under the space's name: invite, copy link,
// mute, the space's events, and the moderators' reports. Each shows to
// those permitted it. Events is a link, marked while its page is open and
// badged with how many events happening now the reader is going to.
export function SpaceActions({ space }: { space: Space }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [copied, setCopied] = useState(false);
  const spaceId = space.id;
  // The events still to come, for the Events button's tooltip, and those
  // happening now that the reader is going to, for its badge.
  const { data: events } = useEvents(spaceId);
  const { data: me } = useMe();
  const now = useMinuteClock();

  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(id);
  }, [copied]);

  // A button is not a link, and only links close the drawer.
  const openSettings = (tab?: "invites" | "reports") => {
    useLayoutStore.getState().closeDrawer();
    navigate({
      to: "/s/$spaceId/settings",
      params: { spaceId },
      search: tab ? { tab } : {},
    });
  };

  const copyLink = async () => {
    const url = shareUrl(spacePath(spaceId), shareOrigin(queryClient));
    if (await copyShareLink(url)) setCopied(true);
  };

  const toggleMute = async () => {
    try {
      const res = await chatClient.setSpaceMuted({
        spaceId,
        muted: !space.muted,
      });
      const muted = res.space?.muted ?? !space.muted;
      patchList<Space>(queryClient, ["spaces"], (spaces) =>
        spaces.map((s) => (s.id === spaceId ? { ...s, muted } : s)),
      );
      // A muted space leaves Activity; an unmuted one comes back.
      queryClient.invalidateQueries({ queryKey: ["activity"] });
    } catch (err) {
      notice({ title: "Couldn't update the space", body: errorText(err) });
    }
  };

  // Those who both manage the space and review its reports.
  const moderates = canManageChannels(space) && canDeleteAnyMessage(space);
  const open = space.openReportCount;
  const muteLabel = space.muted ? "Unmute space" : "Mute space";
  const comingUp = events ? eventsComingUp(events, now) : 0;
  const goingNow = events && me ? liveGoingCards(events, me.id, now) : [];
  const happening = goingNow.length;
  const eventsLabel = [
    "Events",
    comingUp > 0 ? `${comingUp} coming up` : "",
    happening > 0 ? `${happening} happening now that you're going to` : "",
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <div className="space-actions">
      {canCreateInvites(space) && (
        <Tooltip text="Invite people" side="bottom" describes={false}>
          <button
            type="button"
            className="icon-button space-action"
            aria-label="Invite people"
            onClick={() => openSettings("invites")}
          >
            <PersonAddIcon />
          </button>
        </Tooltip>
      )}
      <Tooltip
        text={copied ? "Copied!" : "Copy link"}
        side="bottom"
        describes={false}
        reshow
      >
        <button
          type="button"
          className={`icon-button space-action ${copied ? "copied" : ""}`}
          aria-label={copied ? "Link copied" : "Copy link"}
          onClick={copyLink}
        >
          {copied ? <CheckIcon /> : <LinkIcon />}
        </button>
      </Tooltip>
      <Tooltip text={muteLabel} side="bottom" describes={false}>
        <button
          type="button"
          className={`icon-button space-action ${space.muted ? "muted" : ""}`}
          aria-label="Mute space"
          aria-pressed={space.muted}
          onClick={toggleMute}
        >
          {space.muted ? <BellOffIcon /> : <BellIcon />}
        </button>
      </Tooltip>
      <Tooltip
        text="Events"
        detail={[
          comingUp > 0 ? `${comingUp} coming up` : "",
          happening === 1
            ? `Happening now: ${eventTitle(goingNow[0])}`
            : happening > 1
              ? `${happening} happening now`
              : "",
        ]}
        side="bottom"
        describes={false}
      >
        <Link
          to="/s/$spaceId/events"
          params={{ spaceId }}
          className="icon-button space-action"
          activeProps={{ className: "active" }}
          aria-label={eventsLabel}
        >
          <EventIcon />
          {happening > 0 && (
            <span className="channel-badge space-action-badge">
              {badgeCount(happening)}
            </span>
          )}
        </Link>
      </Tooltip>
      {moderates && (
        <Tooltip text="Reports" side="bottom" describes={false}>
          <button
            type="button"
            className="icon-button space-action"
            aria-label={open > 0 ? `Reports, ${open} to review` : "Reports"}
            onClick={() => openSettings("reports")}
          >
            <FlagIcon />
            {open > 0 && (
              <span className="channel-badge space-action-badge">
                {badgeCount(open)}
              </span>
            )}
          </button>
        </Tooltip>
      )}
    </div>
  );
}
