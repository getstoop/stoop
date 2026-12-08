import { useQueryClient } from "@tanstack/react-query";
import { type CSSProperties, useRef, useState } from "react";
import { shareOrigin, shareUrl } from "../../../../api/shareLinks";
import {
  CalendarIcon,
  DownloadIcon,
  ExternalLinkIcon,
} from "../../../../components/Icons";
import {
  type CalendarEntry,
  calendarEntryOf,
  calendarFile,
  calendarFileName,
  googleCalendarLink,
  outlookCalendarLink,
} from "../../../../core/eventCalendar";
import { channelPath } from "../../../../core/shareLinks";
import type { Channel } from "../../../../gen/stoop/chat/v1/channel_pb";
import type { Message } from "../../../../gen/stoop/chat/v1/message_pb";
import { useDismiss } from "../../../../hooks/useDismiss";
import { announce } from "../../../../stores/announcer";

// The menu's width, so it can hang from the button's right edge.
const WIDTH = 200;
// About its height: three items and its padding.
const HEIGHT = 112;

// Add to calendar on a card, while it is upcoming or live: a menu of
// Google Calendar and Outlook, each a new-event page filled in and
// opened in a new tab, and Download file, a calendar file made here
// (core/eventCalendar). A voice room is placed by its link in Stoop.
// Nothing is sent anywhere until the reader picks.
export function AddToCalendar({
  message,
  spaceId,
  room,
}: {
  message: Message;
  spaceId: string;
  // The voice room, when the reader can see it and voice is on.
  room: Channel | undefined;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<CSSProperties | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => setOpen(null);
  useDismiss(!!open, ref, close);
  // Closed from inside the menu (Escape, or an item chosen): focus goes
  // back to the button, as the composer's plus menu does. Closed because
  // focus or a press went elsewhere, it stays there.
  const closeHere = () => {
    close();
    button.current?.focus();
  };

  // Built when the menu opens, so it holds the card as it now stands.
  const entry: CalendarEntry | null = open
    ? calendarEntryOf(
        message,
        room && {
          name: room.name,
          url: shareUrl(
            channelPath(spaceId, room.id),
            shareOrigin(queryClient),
          ),
        },
      )
    : null;

  const download = (made: CalendarEntry) => {
    const file = new Blob([calendarFile(made, new Date())], {
      type: "text/calendar;charset=utf-8",
    });
    const url = URL.createObjectURL(file);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = calendarFileName(made);
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    announce("Calendar file downloaded");
  };

  return (
    <div ref={ref} className="event-calendar">
      <button
        ref={button}
        type="button"
        className={`chip event-calendar-button${open ? " active" : ""}`}
        aria-haspopup="menu"
        aria-expanded={!!open}
        onClick={() => {
          if (open) return close();
          const rect = button.current?.getBoundingClientRect();
          if (!rect) return;
          // Under the button, or above it when the window ends first
          // (the newest card sits just over the composer).
          const below = rect.bottom + 4 + HEIGHT < window.innerHeight - 8;
          setOpen({
            ...(below
              ? { top: rect.bottom + 4 }
              : { bottom: window.innerHeight - rect.top + 4 }),
            left: Math.max(8, rect.right - WIDTH),
            minWidth: WIDTH,
          });
        }}
      >
        <CalendarIcon size={12} />
        Add to calendar
      </button>
      {open && entry && (
        <div
          className="event-calendar-menu popover"
          role="menu"
          aria-label="Add to calendar"
          style={open}
          onKeyDown={(event) => {
            if (event.key === "Escape") closeHere();
          }}
        >
          <a
            role="menuitem"
            className="option"
            href={googleCalendarLink(entry)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={closeHere}
          >
            <ExternalLinkIcon />
            Google Calendar
          </a>
          <a
            role="menuitem"
            className="option"
            href={outlookCalendarLink(entry)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={closeHere}
          >
            <ExternalLinkIcon />
            Outlook
          </a>
          <button
            type="button"
            role="menuitem"
            className="option"
            onClick={() => {
              download(entry);
              closeHere();
            }}
          >
            <DownloadIcon />
            Download file
          </button>
        </div>
      )}
    </div>
  );
}
