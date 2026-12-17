import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { patchOwnDelete, patchRow } from "../../../api/channelLog";
import { chatClient } from "../../../api/clients";
import { errorText } from "../../../api/errors";
import { setMessagePinned } from "../../../api/pins";
import { cancelEvent } from "../../../api/scheduledEvents";
import {
  eventState,
  scheduledEventOf,
  takesAnswers,
} from "../../../core/scheduledEvents";
import type { Group } from "../../../gen/stoop/chat/v1/group_pb";
import type { Message } from "../../../gen/stoop/chat/v1/message_pb";
import { confirm, notice } from "../../../stores/dialogs";
import { openSidePanel } from "../../../stores/sidePanel";

// What a row's actions do, and the one card or picker open over the list.
// The handlers take the message and stay stable, so rows stay memoised.
export function useRowHandlers(spaceId: string, channelId: string) {
  const queryClient = useQueryClient();
  const [card, setCard] = useState<{ userId: string; anchor: DOMRect } | null>(
    null,
  );
  const [groupCard, setGroupCard] = useState<{
    group: Group;
    anchor: DOMRect;
  } | null>(null);
  // The reaction picker, open for one message at a time.
  const [picker, setPicker] = useState<{
    message: Message;
    anchor: DOMRect;
  } | null>(null);
  // The message the report dialog is open for.
  const [reporting, setReporting] = useState<Message | null>(null);
  // The event card whose edit form is open.
  const [editingEvent, setEditingEvent] = useState<Message | null>(null);

  const remove = useCallback(async (message: Message) => {
    const ok = await confirm({
      title: "Delete this message?",
      action: "Delete",
      danger: true,
    });
    if (!ok) return;
    try {
      await chatClient.deleteMessage({ messageId: message.id });
      // Gone from the list at once, with its pin rows, as the
      // message_deleted events that follow make it; a root with replies
      // stays as a placeholder, which the server's update for it fills in.
      patchOwnDelete(message.channelId, message.id);
    } catch (err) {
      notice({ title: "Couldn't delete the message", body: errorText(err) });
    }
  }, []);

  // A poll goes with its votes, its pin and its closing row.
  const removePoll = useCallback(async (message: Message) => {
    const ok = await confirm({
      title: "Delete this poll?",
      body: "It's removed for everyone, with its votes and results.",
      action: "Delete",
      danger: true,
    });
    if (!ok) return;
    try {
      await chatClient.deleteMessage({ messageId: message.id });
      patchOwnDelete(message.channelId, message.id);
    } catch (err) {
      notice({ title: "Couldn't delete the poll", body: errorText(err) });
    }
  }, []);

  // An event's card, by a moderator or its creator once it is over:
  // gone with the event, its answers and its lines, and with nobody
  // told. While it can still be cancelled the question says so.
  const removeEvent = useCallback(async (message: Message) => {
    const event = scheduledEventOf(message);
    const open = !!event && takesAnswers(eventState(event, new Date()));
    const ok = await confirm({
      title: "Delete this event?",
      body: open
        ? "The event and its card are removed for everyone, with every answer. Nobody is told: to let the people going know, cancel it instead."
        : "The event and its card are removed for everyone, with every answer.",
      action: "Delete event",
      cancel: "Keep event",
      danger: true,
    });
    if (!ok) return;
    try {
      await chatClient.deleteMessage({ messageId: message.id });
      patchOwnDelete(message.channelId, message.id);
    } catch (err) {
      notice({ title: "Couldn't delete the event", body: errorText(err) });
    }
  }, []);

  // Cancelling keeps the card, struck through, and tells the people
  // going.
  const cancelEventOf = useCallback(async (message: Message) => {
    const ok = await confirm({
      title: "Cancel this event?",
      body: "The card stays, marked cancelled, and everyone going is told. A cancelled event can't be brought back.",
      action: "Cancel event",
      cancel: "Keep event",
      danger: true,
    });
    if (ok) await cancelEvent(message);
  }, []);

  // A system message: a moderator removes the line, not what it records.
  const removeSystem = useCallback(async (message: Message) => {
    const ok = await confirm({
      title: "Delete this line from the channel?",
      body: "It's removed for everyone. What it records stays as it is.",
      action: "Delete",
      danger: true,
    });
    if (!ok) return;
    try {
      await chatClient.deleteMessage({ messageId: message.id });
      patchRow(message.channelId, message.id, (row) => ({
        ...row,
        deleted: true,
      }));
    } catch (err) {
      notice({ title: "Couldn't delete it", body: errorText(err) });
    }
  }, []);

  // A delivered reminder, by the person who set it or a moderator: gone
  // from the list at once, as a message is.
  const removeReminder = useCallback(async (message: Message) => {
    const ok = await confirm({
      title: "Delete this reminder?",
      body: "It's removed for everyone.",
      action: "Delete",
      danger: true,
    });
    if (!ok) return;
    try {
      await chatClient.deleteMessage({ messageId: message.id });
      patchOwnDelete(message.channelId, message.id);
    } catch (err) {
      notice({ title: "Couldn't delete the reminder", body: errorText(err) });
    }
  }, []);

  // The card goes for everyone; the server's update for the message
  // takes it out of the row. A linked message's card may stand for more
  // than one link to it.
  const dismissPreview = useCallback(
    async (message: Message, urls: string[]) => {
      const ok = await confirm({
        title: "Remove this preview?",
        body: "It's removed for everyone.",
        action: "Remove",
      });
      if (!ok) return;
      try {
        for (const url of urls) {
          await chatClient.dismissLinkPreview({ messageId: message.id, url });
        }
      } catch (err) {
        notice({ title: "Couldn't remove the preview", body: errorText(err) });
      }
    },
    [],
  );

  const showCard = useCallback((userId: string, anchor: DOMRect) => {
    setGroupCard(null);
    setCard({ userId, anchor });
  }, []);
  const showGroup = useCallback((group: Group, anchor: DOMRect) => {
    setCard(null);
    setGroupCard({ group, anchor });
  }, []);
  const showPicker = useCallback(
    (message: Message, anchor: DOMRect) => setPicker({ message, anchor }),
    [],
  );
  const report = useCallback((message: Message) => setReporting(message), []);
  const editEvent = useCallback(
    (message: Message) => setEditingEvent(message),
    [],
  );
  const togglePin = useCallback(
    (message: Message) =>
      setMessagePinned(queryClient, message, !message.pinned),
    [queryClient],
  );
  const openThreadOf = useCallback(
    (message: Message) =>
      openSidePanel("thread", { spaceId, channelId, rootId: message.id }),
    [spaceId, channelId],
  );
  const openOrigin = useCallback(
    (message: Message) =>
      openSidePanel("thread", {
        spaceId,
        channelId,
        rootId: message.threadRootId,
        focusId: message.id,
      }),
    [spaceId, channelId],
  );

  return {
    card,
    setCard,
    groupCard,
    setGroupCard,
    picker,
    setPicker,
    reporting,
    setReporting,
    editingEvent,
    setEditingEvent,
    editEvent,
    cancelEvent: cancelEventOf,
    removeEvent,
    remove,
    removePoll,
    removeSystem,
    removeReminder,
    dismissPreview,
    showCard,
    showGroup,
    showPicker,
    report,
    togglePin,
    openThreadOf,
    openOrigin,
  };
}
