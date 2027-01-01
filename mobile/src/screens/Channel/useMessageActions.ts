import type { ChannelLog } from "@stoop/core/channelLog";
import type { GroupedRow } from "@stoop/core/grouping";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import * as Haptics from "expo-haptics";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { Alert, type FlatList, Keyboard, Platform } from "react-native";
import { errorText } from "../../api/errors";
import type { ChannelEngine } from "./channelEngine";
import type { ComposerHandle } from "./Composer";

// What a screen of messages does with the message menu and its composer,
// shared by the channel and a thread: the message whose menu is open, the
// one the composer quotes and the one it edits, each held by id (never a
// quote and an edit at once), and a line saying what was refused (or
// that a report was sent). The
// menu closes with its message (deleted, or left as a placeholder) or
// with the channel; the quote and the edit go with their message,
// silently. A quote or an edit picked opens the composer once the menu
// has gone, and its row is scrolled to the middle of what the keyboard
// leaves, once, while the screen is the one on top (`focused`). Where
// no composer is shown (`composing` false: a thread that takes no
// replies, a channel the reader can't post in) there is nothing to
// quote or edit into, and a quote or an edit held goes as that starts
// (the composer unmounts; its unsent draft waits on the device, saved by
// useSavedDraft, and is back when it mounts again). A draft restored
// with a quote asks for its reply back (`restoreQuote`), which is set
// once the log has its first page (`opened`) if the message is held
// there, as web's useRestoredQuote does. A change of `scope` (another
// channel, another thread) lets it all go.
// A link card's × asks first, as web's does, and takes the card off for
// everyone: every link to its message, for a linked message's card.

// How long a refusal's line stays.
const NOTICE_MS = 4000;
// How long after the keyboard is announced the list has made room for it
// (iOS animates the two together, over about a quarter of a second).
const KEYBOARD_SETTLE_MS = 350;

// A refusal, in the danger colour, unless it is `done`: something that
// went through (a report sent), in the text colour.
export type Notice = { title: string; body?: string; done?: boolean };

export function useMessageActions({
  scope,
  shown,
  log,
  gone,
  opened,
  engine,
  focused,
  composing = true,
  list,
  items,
  onScrollToRow,
}: {
  scope: string;
  // The messages a menu can be open on.
  shown: Message[];
  log: ChannelLog;
  // The channel has gone, or can't be shown.
  gone: boolean;
  // The log has its first page for this scope, so a message it doesn't
  // hold is one it won't.
  opened: boolean;
  engine: Pick<ChannelEngine, "react" | "remove" | "pin" | "dismissPreview">;
  focused: boolean;
  composing?: boolean;
  list: RefObject<FlatList<GroupedRow> | null>;
  // The list's rows, newest first.
  items: GroupedRow[];
  // The list is about to be scrolled to the quoted or edited row.
  onScrollToRow?: () => void;
}) {
  const { react, remove, pin, dismissPreview: dismissCard } = engine;
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [replyToId, setReplyToId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  // A restored draft's quote, waiting for the log to say whether its
  // message is there.
  const [restoring, setRestoring] = useState<string | null>(null);
  // Whether the composer opens once the menu has gone (a quote or an
  // edit picked), and whether that row is still owed its scroll: once,
  // as the keyboard first comes up for it, never again for a later
  // keyboard.
  const openComposer = useRef(false);
  const scrollOnce = useRef(false);
  const composer = useRef<ComposerHandle>(null);
  // What was refused, for a moment, with the server's reason when there
  // is one: the latest replaces the one before it.
  const [notice, setNotice] = useState<Notice | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const shownScope = useRef(scope);
  if (shownScope.current !== scope) {
    shownScope.current = scope;
    if (menuFor) setMenuFor(null);
    if (replyToId) setReplyToId(null);
    if (editingId) setEditingId(null);
    if (restoring) setRestoring(null);
    openComposer.current = false;
    scrollOnce.current = false;
  }

  // A message's menu, or a system message's (SystemMenu), which the
  // screen offers only to a moderator.
  const openMenu = useCallback((message: Message) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setMenuFor(message.id);
  }, []);
  const closeMenu = useCallback(() => setMenuFor(null), []);
  const show = useCallback((next: Notice) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNotice(next);
    noticeTimer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  }, []);
  const notify = useCallback((title: string, body?: string) => show({ title, body }), [show]);
  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    },
    [],
  );
  const reactTo = useCallback(
    (message: Message, emoji: string) => {
      react(message, emoji).catch((err) => notify("Couldn't react", errorText(err)));
    },
    [react, notify],
  );
  const deleteMessage = useCallback(
    (message: Message) => {
      remove(message).catch((err) => notify("Couldn't delete the message", errorText(err)));
    },
    [remove, notify],
  );
  // A system message, by a moderator: the line goes, not what it records.
  const deleteSystem = useCallback(
    (message: Message) => {
      remove(message).catch((err) => notify("Couldn't delete it", errorText(err)));
    },
    [remove, notify],
  );
  // A delivered reminder, by the person who set it or a moderator.
  const deleteReminder = useCallback(
    (message: Message) => {
      remove(message).catch((err) => notify("Couldn't delete the reminder", errorText(err)));
    },
    [remove, notify],
  );
  // Pin message or Unpin message, whichever the row's flag makes it.
  const togglePin = useCallback(
    (message: Message) => {
      const pinned = !message.pinned;
      pin(message, pinned).catch((err) => notify(pinned ? "Couldn't pin" : "Couldn't unpin", errorText(err)));
    },
    [pin, notify],
  );
  const linkNotCopied = useCallback(() => notify("Couldn't copy the link"), [notify]);
  const textNotCopied = useCallback(() => notify("Couldn't copy the text"), [notify]);
  // A link card's link that nothing on the phone would open.
  const linkNotOpened = useCallback(() => notify("Couldn't open the link"), [notify]);
  // A report the server has, said with what became of the block its
  // sheet's box asked for (ReportSheet, reportSentNotice), and a report
  // refused once the sheet had gone, the refusal already in words.
  const reportSent = useCallback((text: string) => show({ title: text, done: true }), [show]);
  const reportFailedLate = useCallback((text: string) => notify(text), [notify]);
  const dismissPreview = useCallback(
    (message: Message, urls: string[]) =>
      Alert.alert("Remove this preview?", "It's removed for everyone.", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: async () => {
            try {
              for (const url of urls) await dismissCard(message, url);
            } catch (err) {
              notify("Couldn't remove the preview", errorText(err));
            }
          },
        },
      ]),
    [dismissCard, notify],
  );
  const quote = useCallback((message: Message) => {
    setEditingId(null);
    setReplyToId(message.id);
    openComposer.current = true;
    scrollOnce.current = true;
  }, []);
  const startEdit = useCallback((message: Message) => {
    setReplyToId(null);
    setEditingId(message.id);
    openComposer.current = true;
    scrollOnce.current = true;
  }, []);
  const endEdit = useCallback(() => setEditingId(null), []);
  // A refused send's quote coming back: only onto the channel it was for,
  // and not over an edit begun meanwhile.
  const reply = useCallback(
    (message: Message) => {
      if (message.channelId === log.channelId && !editingId) setReplyToId(message.id);
    },
    [log.channelId, editingId],
  );
  const cancelReply = useCallback(() => setReplyToId(null), []);
  // The quote a restored draft had: the words are back already; the reply
  // is set once the log can say its message is held and not deleted, and
  // not over an edit begun meanwhile. Otherwise the words stay without it.
  // None (the words were sent before the log answered) takes back one
  // still waiting.
  const restoreQuote = useCallback((messageId: string | undefined) => setRestoring(messageId ?? null), []);
  useEffect(() => {
    if (restoring === null || !opened) return;
    const row = log.rows.get(restoring);
    if (row && !row.deleted && !editingId) setReplyToId(restoring);
    setRestoring(null);
  }, [restoring, opened, log, editingId]);

  const menuMessage = menuFor ? shown.find((message) => message.id === menuFor) : undefined;
  // The menu closes without its own fade, by an abrupt unmount, when the
  // message goes (deleted, or left as a placeholder) or the channel does;
  // the id it held is let go too. A closing animation for these is a
  // later slice's.
  const menuGone = !!menuFor && (!menuMessage || menuMessage.deleted || gone);
  useEffect(() => {
    if (menuGone) setMenuFor(null);
  }, [menuGone]);
  // The composer opens for a quote or an edit once the menu's modal is
  // gone, so its field can take the keyboard.
  useEffect(() => {
    if (menuFor || !openComposer.current) return;
    openComposer.current = false;
    composer.current?.open();
  }, [menuFor]);
  // The quote and the message being edited, as the log holds them; gone
  // with the message.
  const replyRow = replyToId ? log.rows.get(replyToId) : undefined;
  const replyTo = composing && replyRow && !replyRow.deleted ? replyRow : null;
  const replyGone = !!replyToId && !replyTo;
  useEffect(() => {
    if (replyGone) setReplyToId(null);
  }, [replyGone]);
  const editRow = editingId ? log.rows.get(editingId) : undefined;
  const editing = composing && editRow && !editRow.deleted ? editRow : null;
  const editGone = !!editingId && !editing;
  useEffect(() => {
    if (editGone) setEditingId(null);
  }, [editGone]);
  // The list makes room for the keyboard by shrinking from the bottom,
  // and the card floats over its foot, so the quoted or edited row can
  // end up under either: once the keyboard has settled, it is scrolled
  // to the middle of what is left, whether or not it was in view (the
  // list can't tell a row under the card from one in the clear). Once
  // per pick: a later keyboard, with the reader scrolled away to read,
  // leaves the list be. A row the list doesn't hold (a thread's root,
  // over its replies) stays where it is.
  const targetId = replyToId ?? editingId;
  // The keyboard is listened for here, not held as state, so the
  // screen is not drawn again as it comes up.
  useEffect(() => {
    if (!targetId || !focused) return;
    const ios = Platform.OS === "ios";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = () => {
      if (!scrollOnce.current || timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        scrollOnce.current = false;
        const index = itemsRef.current.findIndex((item) => item.kind === "message" && item.message.id === targetId);
        if (index < 0) return;
        onScrollToRow?.();
        list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true });
      }, KEYBOARD_SETTLE_MS);
    };
    // Put away before it settled: the scroll is still owed to the next
    // keyboard.
    const unsettle = () => {
      clearTimeout(timer);
      timer = undefined;
    };
    // Up already (a quote picked with the composer open), or on its way.
    if (Keyboard.isVisible()) settle();
    const shown = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", settle);
    const hidden = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", unsettle);
    return () => {
      shown.remove();
      hidden.remove();
      clearTimeout(timer);
    };
  }, [targetId, focused, list, onScrollToRow]);

  // Which ring a row wears: the quote's or the edit's.
  const targetOf = useCallback(
    (message: Message) => (message.id === replyToId ? "reply" : message.id === editingId ? "edit" : undefined),
    [replyToId, editingId],
  );

  return {
    composer,
    menuFor,
    menuMessage: menuMessage && !menuMessage.deleted ? menuMessage : undefined,
    openMenu,
    closeMenu,
    notice,
    notify,
    reactTo,
    deleteMessage,
    deleteSystem,
    deleteReminder,
    togglePin,
    dismissPreview,
    linkNotCopied,
    textNotCopied,
    linkNotOpened,
    reportSent,
    reportFailedLate,
    quote,
    startEdit,
    endEdit,
    reply,
    cancelReply,
    restoreQuote,
    replyTo,
    editing,
    targetOf,
  };
}
