import { isByBlocked, isHidden } from "@stoop/core/blocks";
import { headerBeginning, headerPlace, NO_ROOMS } from "@stoop/core/channelHeader";
import { channelItems } from "@stoop/core/channelLog";
import type { CommandName } from "@stoop/core/commands";
import { dmIsNotes } from "@stoop/core/dms";
import { eventNews } from "@stoop/core/eventLines";
import { type GroupedRow, groupedRows } from "@stoop/core/grouping";
import { withoutHiddenSystemRows } from "@stoop/core/systemMessages";
import {
  canDeleteAnyMessage,
  canManageChannels,
  canPost,
  canReportMessage,
  canStartThreads,
} from "@stoop/core/permissions";
import type { PollRequest } from "@stoop/core/pollForm";
import { isPollRow, pollPermissions } from "@stoop/core/polls";
import { type ReminderRequest, reminderPlace, reminderSetText } from "@stoop/core/reminderForm";
import { isReminderRow, mayDeleteReminder } from "@stoop/core/reminders";
import {
  eventPermissions,
  eventState,
  scheduledEventOf,
  takesAnswers,
} from "@stoop/core/scheduledEvents";
import type { TimePollRequest } from "@stoop/core/timePollForm";
import { ChannelKind } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, PixelRatio, Platform, StyleSheet, Text, View } from "react-native";
import { errorText } from "../../api/errors";
import { useServerStatus } from "../../api/instance";
import { markRead } from "../../api/messages";
import { createReminder, deleteReminder, type SetReminder } from "../../api/reminders";
import { channelLink, messageLink } from "../../api/shareLinks";
import { useAudioPlayback } from "../../components/Attachments/audio";
import { useLinkPreviewActions } from "../../components/LinkPreviews/context";
import MessageContexts from "../../components/MessageContexts";
import RowCell from "../../components/RowCell";
import Viewer from "../../components/Viewer";
import { itemKey } from "../../components/Viewer/items";
import { useViewer } from "../../components/Viewer/useViewer";
import { useBlockedRows } from "../../blocks/useBlockedRows";
import { useAppActive } from "../../hooks/useAppActive";
import { usePushOnce } from "../../hooks/usePushOnce";
import { useFocusedPlace } from "../../notifications/focus";
import { useClearedToMarker } from "../../notifications/useClearedToMarker";
import type { SavedServer } from "../../servers";
import { type Theme, tokens, useTheme } from "../../theme";
import AccountClosed from "./AccountClosed";
import BlockedMessage from "./BlockedMessage";
import CallPill, { useCallPill } from "./CallPill";
import ChannelOutcome from "./ChannelOutcome";
import ChannelTitle from "./ChannelTitle";
import ChannelTitleMenu from "./ChannelTitleMenu";
import ConversationTitle from "./ConversationTitle";
import Composer from "./Composer";
import ComposerDock from "./ComposerDock";
import Divider from "./Divider";
import EventMenu from "./EventMenu";
import EventLineRow from "./EventLineRow";
import EventRow from "./EventRow";
import JumpToLatest from "./JumpToLatest";
import { showsLanding } from "./landing";
import MessageMenu from "./MessageMenu";
import MessageRow from "./MessageRow";
import PageRetry from "./PageRetry";
import PollForm from "./PollForm";
import PollMenu from "./PollMenu";
import PollRow from "./PollRow";
import PollVotes from "./PollVotes";
import PostingClosed from "./PostingClosed";
import ReminderForm from "./ReminderForm";
import ReminderMenu from "./ReminderMenu";
import ReminderNotice, { type ShownReminder } from "./ReminderNotice";
import ReminderRow from "./ReminderRow";
import ScreenHeader, { useHeaderClearance, useHeaderReach } from "./ScreenHeader";
import SystemMenu from "./SystemMenu";
import SystemRow from "./SystemRow";
import TimePollForm from "./TimePollForm";
import type { ChannelEngine } from "./channelEngine";
import { readOnlyPartner } from "./readOnlyPartner";
import { askPending, type FocusAsk, sameAsk } from "./focusAsk";
import { createEdgeHold } from "./edgeHold";
import { channelMute } from "./headerActions";
import { offersLeave } from "./leaveRules";
import { createNewerAsk, NEAR } from "./newerAsk";
import { newestToRead, readShown } from "./readPass";
import { membersRoute, pinsRoute, threadRoute } from "./routes";
import { newCount, nextSeen, type Seen } from "./unseen";
import { useChannelLinks } from "./useChannelLinks";
import { useChannelLog } from "./useChannelLog";
import { useConversationMenu } from "./useConversationMenu";
import { useEventActions } from "./useEventActions";
import { useEventForm } from "./useEventForm";
import { useFlash } from "./useFlash";
import { useFollowSend } from "./useFollowSend";
import { useLanding } from "./useLanding";
import { useLeaveChannel } from "./useLeaveChannel";
import { useMentionNames } from "./useMentionNames";
import { useMessageActions } from "./useMessageActions";
import { usePollActions } from "./usePollActions";
import { useScrollRetry } from "./useScrollRetry";

// A channel, pushed over its space: its messages newest at the bottom,
// older pages loading as the reader scrolls up, and the realtime socket
// adding, changing and removing messages as they happen. It opens at the
// "New" line when there is one, on the page around it when that is far
// back (api/openingPage), and marks the whole channel read while it is on
// screen once what it has loaded passes the reader's marker, or, in a
// channel never opened, reaches the newest message (readPass).
// Opened at a message (`focusId`, the search's row), it opens on the
// page around it instead, the row
// scrolled to the middle, or by its top under the header when it is too
// tall for that (useLanding), and ringed for a moment (useFlash), or on its
// root for a reply that shows only in its thread, which is pushed on the
// reply; from either the range stops short of the newest message: newer
// pages load as the reader scrolls down, what
// arrives is counted on the pill rather than shown, and the pill (shown
// the while) or the reader's own send reloads the newest page and lands
// at the bottom. What arrives while the reader has scrolled away from
// the newest message is counted there too, and stays unread until they
// are back at it (unseen.ts). The composer floats over the
// bottom of the list and rides up with the keyboard; what it sends
// comes back as a row the same way an event does. A long press on a
// message opens its menu over the channel (MessageMenu); a reaction, a
// pin or a delete from it goes through useChannelLog, and one the server refuses
// is said in a line over the composer for a moment, as is a link the
// clipboard refused. Quote in reply makes the message the composer's
// quote: this screen holds it by id while the composer is on this
// channel, rings its row, and once the menu has gone opens the composer
// over it, the row scrolled to the middle of what the keyboard leaves,
// once; the quote goes with a send, Cancel reply, the channel, or the
// message itself (deleted, or left as a placeholder), silently. Edit
// message holds the message the same way, for the composer to edit;
// one at a time between the two, so an edit begun drops a quote and a
// quote picked ends an edit. A root's replies line, or Reply in thread
// once the menu has gone, pushes the thread over the channel
// (screens/Thread), which shares this screen's log, as does the line on
// a reply also sent to the channel, which opens its thread on it. A tap
// on a picture opens the viewer over the channel (components/Viewer),
// stepping through the pictures it has loaded. The header floats over
// the list's head (ScreenHeader): Search in it pushes the space's
// search screen (screens/Search) narrowed to this channel, and the bell
// mutes the channel, or unmutes it, as its row's menu on the Spaces tab
// does (shown muted, and inert, in a muted space). A channel's title
// is a button that grows into its menu (TitleMenu, ChannelTitleMenu):
// the topic, Mute, Search and Copy link, and Pinned messages, which
// pushes the channel's pins (screens/Pins), whose rows come back here
// at their message, and Members, which pushes who is in it
// (screens/Members), and in a private channel Leave channel, which
// asks first and, once the server has taken it, goes back to where the
// reader came from (useLeaveChannel). The
// menu, the quote, the edit and the refusals are useMessageActions',
// shared with the thread; the layout is ComposerDock's. What is held and
// what each answer and event does to it is the channel log's
// (core/channelLog, under core/channelScreen, through useChannelLog);
// this screen marks read and draws. In an announcement channel, for
// someone who can't post there (core/permissions canPost), a line says
// so in the composer's place, as on web, and the menu has no Quote in
// reply or Edit message; so does a one-to-one conversation with someone
// who has deleted their account or been deactivated (AccountClosed); a quote or an edit begun goes as that starts.
// An unsent draft waits on the device (Composer, useSavedDraft) and is
// back if posting reopens. A system message (the channel renamed, its
// topic set) is a row of its own (SystemRow); a long press on one opens
// its menu, Delete alone, for a moderator (SystemMenu), and nothing for
// anyone else. A pin row's excerpt goes to the pinned message, as a link
// to it does. A delivered reminder is a row of its own (ReminderRow),
// whose long press opens its menu (ReminderMenu) for anyone: Copy text,
// and Delete for whoever may. Reminder in the attach sheet, or /remind
// in the composer, opens the reminder's form (ReminderForm); once the
// server has set it, a notice over the composer (ReminderNotice) says
// when, with Undo, until the channel changes. An event's card is a row of
// its own (EventRow), answered, joined and added to the calendar there
// (useEventActions); its long press opens its menu (EventMenu). Its
// start, change and cancel lines are rows of their own (EventLineRow), at
// a reminder's size, the start line with Join while the event happens;
// a long press on one is a system row's.
//
// In a space, a message, poll, event card or delivered reminder by
// someone the reader blocked is a placeholder (BlockedMessage; the rule is
// core/blocks, the rows core/grouping's): the app's own doing, from the
// server's held block list (src/blocks), so nothing the server is asked
// or told changes and the marker moves past a placeholder as past any
// message. Show opens that one message as its own row, marked Blocked,
// and Hide message in its menu puts the placeholder back; which are
// opened is held here (useBlockedRows), for this channel, until the
// screen is left. A jump to a hidden message lands on its placeholder.
// No row is drawn, and nothing is marked read, before the block list has
// answered. Not in a direct message, where nobody is hidden.
//
// A direct message is this screen with no space (an empty spaceId, its
// route under /dm): titled by who it is with (ConversationTitle), with
// no Search and no pins, as on web, and nobody's messages to moderate;
// its bell mutes the conversation, and its title opens into its own
// menu (useConversationMenu): Mute and Copy link, Close conversation,
// and for one other person, Block.
//
// A voice room's chat is this screen inside the room's (screens/VoiceRoom,
// on its Chat side), given `under`: the room draws its own header and
// its switch over this, so there is no header here, and the list and
// what stands in for it clear `under` instead.
//
// While the app is in a call, the call pill floats under this screen's
// own header (CallPill), and the list and what stands in for it clear
// both. Not inside a voice room, which has its switch there.

export default function Channel({
  server,
  spaceId,
  channelId,
  focusId,
  focusAt,
  under,
}: {
  server: SavedServer;
  spaceId: string;
  channelId: string;
  // The message to open at, from the route.
  focusId?: string;
  // Which ask to open at it this is, from the route where it gives
  // one (the pins list): the same message asked for again is gone to
  // again.
  focusAt?: string;
  // How far down a header drawn by the screen around this one reaches.
  under?: number;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  // The header floats over the list (ScreenHeader), so the list and what
  // stands in for it clear it by this much.
  const ownHeader = useHeaderClearance();
  // The call pill starts where the header ends as drawn, and takes its
  // own room under that.
  const { reach, onReach } = useHeaderReach();
  const callPill = useCallPill();
  const pill = callPill.clearance;
  const headerHeight = under ?? (pill ? reach + pill : ownHeader);
  const router = useRouter();
  const focused = useIsFocused();
  const status = useServerStatus(server.origin);
  const { state, engine } = useChannelLog(server, spaceId, channelId);
  const { older, newer, retry, send, edit } = engine;
  const { log, header, outcome, token, newAfter, loadingOlder, landOn } = state;
  const { hasNewer } = log.channel;
  // Who is hidden here, and which of their rows the reader opened: in a
  // space only (a direct message has an empty spaceId).
  const blocks = useBlockedRows(server.id, channelId, spaceId !== "");
  const active = useAppActive();
  // The thread Reply in thread opens once the menu has gone, by its root.
  const threadAfterMenu = useRef<string | null>(null);
  // The event whose Add to calendar was picked in its menu, opened once
  // the menu has gone (on iOS once its modal is dismissed, EventMenu):
  // the system's screen comes up over this one.
  const calendarAfterMenu = useRef<Message | null>(null);
  const list = useRef<FlatList<GroupedRow>>(null);
  // Whether the reader has scrolled up from the newest message, for the
  // jump back to it, and for what arrives meanwhile being unseen.
  const [away, setAway] = useState(false);
  const followSend = useFollowSend(list);
  // What this screen remembers about the channel shown: the newest
  // message it marked the channel read for, the channel's last message as
  // the screen opened (null before the header), and the message it jumped
  // to on which log. Another channel starts afresh.
  const marked = useRef("");
  const lastAtOpening = useRef<string | null>(null);
  const jumped = useRef<FocusAsk | null>(null);
  // The last such jump that has settled, found or not.
  const [settledAsk, setSettledAsk] = useState<FocusAsk | null>(null);
  const shownChannel = useRef(channelId);
  if (shownChannel.current !== channelId) {
    shownChannel.current = channelId;
    marked.current = "";
    lastAtOpening.current = null;
    jumped.current = null;
    threadAfterMenu.current = null;
    calendarAfterMenu.current = null;
  }
  // Whether the screen is still mounted, for a jump answering after it
  // has gone.
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const { flashId, flash } = useFlash();

  // The channel's shown rows, oldest first; the same array while nothing
  // shown changed. A system row of a kind this app does not know that is
  // quiet shows nothing, so it is left out before grouping.
  const shown = channelItems(log);
  const messages = useMemo(() => withoutHiddenSystemRows(shown), [shown]);
  // What decides whether a start line's Join shows: the card and the
  // change lines, for each event the screen holds.
  const news = useMemo(() => eventNews(messages), [messages]);

  // A screen pushed over the channel (a thread, the search), one at a
  // time.
  const pushOnce = usePushOnce();
  // The thread pushed over the channel, by its root's id.
  const pushThread = useCallback(
    (rootId: string, focusId?: string) =>
      pushOnce(() => router.push(threadRoute(server.id, spaceId, channelId, rootId, focusId))),
    [pushOnce, router, server.id, spaceId, channelId],
  );
  // The space's search, starting in this channel.
  const openSearch = useCallback(
    () =>
      pushOnce(() =>
        router.push({ pathname: "/s/[id]/space/[spaceId]/search", params: { id: server.id, spaceId, c: channelId } }),
      ),
    [pushOnce, router, server.id, spaceId, channelId],
  );
  // The channel's pinned messages.
  const openPins = useCallback(
    () => pushOnce(() => router.push(pinsRoute(server.id, spaceId, channelId))),
    [pushOnce, router, server.id, spaceId, channelId],
  );
  // Who is in the channel.
  const openMembers = useCallback(
    () => pushOnce(() => router.push(membersRoute(server.id, spaceId, channelId))),
    [pushOnce, router, server.id, spaceId, channelId],
  );
  const openThread = useCallback((message: Message) => pushThread(message.id), [pushThread]);
  // A reply also sent here opens its thread on it.
  const openOrigin = useCallback(
    (message: Message) => pushThread(message.threadRootId, message.id),
    [pushThread],
  );
  // The whole channel is marked read while it is on screen with the app
  // open, once the newest message in the range is after the reader's
  // marker, even where the range stops short of the newest; one never
  // opened, with no marker, only once the range reaches it (readPass).
  // In a range that reaches the newest the server is told which message
  // that is, so one arriving meanwhile, out of view, is not read with it.
  // In one that stops short it is asked to read up to the channel's last
  // message, whichever that is: the header's is as old as its last load,
  // and no event moves it. Moving the marker reads the activity it passes, on
  // the server, and its channelRead event is what reloads the badges
  // (src/alerts, the space's screen) and moves the header's marker, so
  // what arrives beyond the range afterwards is unread until a page
  // passes the marker again. Not while the channel is on its way to the
  // message it is opened at: a thread under this screen may hold the
  // newest page, which would be read before the page around that message
  // comes (focusAsk).
  const onItsWay = askPending(focusId ? { engine, id: focusId, at: focusAt } : null, jumped.current, settledAsk);
  const lastMessageId = header?.channel.lastMessageId ?? "";
  const readTo = header?.channel.lastReadMessageId ?? "";
  if (header) lastAtOpening.current ??= lastMessageId;
  useClearedToMarker(server.id, channelId, readTo, focused && active);
  // How far the reader has seen it: what arrives while they are away from
  // the newest message is not seen, so not read, until they are back
  // there (unseen.ts).
  const mount = `${channelId}/${log.channel.generation}`;
  const newestHeld = log.channel.newestId ?? "";
  const atEdge = !away && (landOn === null || landOn === "bottom");
  const [heldSeen, setSeen] = useState<Seen>({ mount: "", live: false, to: "" });
  const seenRange = nextSeen(heldSeen, {
    mount,
    live: !hasNewer,
    newestId: newestHeld,
    atEdge,
  });
  if (seenRange !== heldSeen) setSeen(seenRange);
  const newestId = useMemo(
    () => newestToRead(messages, lastMessageId, seenRange.to),
    [messages, lastMessageId, seenRange.to],
  );
  const loaded = !!token && !!header && blocks.ready && !onItsWay;
  useEffect(() => {
    void readShown(
      { marked },
      {
        loaded: !!newestId && loaded,
        newestId,
        readTo,
        live: !hasNewer,
        onScreen: focused && active,
      },
      () => markRead(server.origin, token, channelId, hasNewer ? "" : newestId),
    );
  }, [newestId, hasNewer, token, focused, active, server.origin, channelId, header, blocks.ready, onItsWay]);

  // Newest first, for a list drawn from the bottom up. Of the header only
  // who is reading matters here, so a member joining doesn't regroup. The
  // day lines ("Today") read the clock, so a new day does: on the first
  // render after midnight, which coming back to the app always brings.
  // No rows before the block list has answered (useBlockedRows `ready`):
  // the screen waits as it does for the header.
  const readerId = blocks.ready ? header?.myUserId : undefined;
  // What the jump control counts.
  const unseen = useMemo(
    () =>
      readerId !== undefined
        ? newCount(log.rows, seenRange.to, readTo, lastAtOpening.current ?? "", readerId, blocks.blocked)
        : 0,
    [log.rows, seenRange.to, readTo, readerId, blocks.blocked],
  );
  const today = new Date().toDateString();
  const items = useMemo(
    () =>
      readerId !== undefined
        ? groupedRows(messages, newAfter, readerId, new Date(), blocks.blocked, blocks.opened).reverse()
        : [],
    [messages, newAfter, readerId, today, blocks.blocked, blocks.opened],
  );
  // Whether the reader may post here: otherwise there is no composer, and
  // nothing to quote or edit into. A one-to-one conversation with someone
  // whose account is deleted or deactivated stays to read only
  // (readOnlyPartner).
  // No reacting, voting, answering an event, or changing a poll or an
  // event there either: the server refuses every write but a delete.
  const gonePartner = header ? readOnlyPartner(header.dm, header.myUserId) : undefined;
  const posting = !gonePartner && canPost(header?.space, header?.channel);
  // Android's list held at its newest edge while what arrives there is
  // drawn (edgeHold); each list has its own.
  const edgeHold = useMemo(
    () => createEdgeHold(() => list.current?.scrollToOffset({ offset: 0, animated: false })),
    [mount],
  );
  // What arrives here while it is being read rings nothing. In a direct
  // message that is what the reader has seen, or will as it lands: they
  // are at the newest message, or the list is held there (edgeHold). An
  // item may come before its message or after it: before, the edge
  // answers; after, what is seen does, though the row has since pushed
  // the list off the edge.
  useFocusedPlace(
    {
      serverId: server.id,
      channelId,
      reveals: (messageId) =>
        loaded && (messageId <= seenRange.to || (!hasNewer && (atEdge || edgeHold.holding()))),
    },
    focused && active,
  );
  const actions = useMessageActions({
    scope: channelId,
    shown: messages,
    log,
    gone: !!outcome,
    opened: log.channel.generation > 0,
    engine,
    focused,
    composing: posting,
    list,
    items,
    onScrollToRow: edgeHold.release,
  });
  const { menuFor, menuMessage, notify } = actions;
  const polls = usePollActions({ scope: channelId, shown: messages, myUserId: readerId, engine, notify });
  const events = useEventActions({
    server,
    spaceId,
    myUserId: readerId,
    rooms: header?.rooms ?? NO_ROOMS,
    voiceOn: !!header?.space?.voiceEnabled,
    engine,
    notify,
  });
  // Going to a message: the log lands on it (channelEngine jumpTo), or on
  // its root, with the thread pushed on the reply; one the server no
  // longer has is said over the composer, the channel staying as it was.
  const jumpToMessage = useCallback(
    (messageId: string) =>
      engine.jumpTo(messageId).then(({ outcome, threadRootId }) => {
        if (!alive.current) return;
        if (outcome === "missing") notify("Couldn't find that message");
        else if (outcome === "failed") notify("Couldn't open that message");
        else if (threadRootId) pushThread(threadRootId, messageId);
      }),
    [engine, notify, pushThread],
  );
  // Opening at a message, once per ask on the log shown (focusAsk; the
  // search or the pins list dismissing to this screen changes the
  // params on it, rather than mounting it again).
  useEffect(() => {
    if (!focusId) return;
    const ask = { engine, id: focusId, at: focusAt };
    if (sameAsk(jumped.current, ask)) return;
    jumped.current = ask;
    void jumpToMessage(focusId).then(() => {
      if (alive.current && jumped.current === ask) setSettledAsk(ask);
    });
  }, [focusId, focusAt, engine, jumpToMessage]);
  // Where the log says to land, once this screen is the one on top: at
  // the bottom (the newest page back), on a row, placed and ringed for a
  // moment, or on the "New" line as the channel opens (useLanding). A
  // replaced range is a list of its own (`mount`).
  // Newer pages load as the reader scrolls down from where the list
  // landed (newerAsk); each list has its own.
  const newerAsk = useMemo(() => createNewerAsk(() => void newer()), [newer, mount]);
  const landedBottom = useCallback(() => setAway(false), []);
  const landing = useLanding({
    list,
    rows: items,
    landOn,
    mount,
    ready: !!header && blocks.ready,
    onTop: focused,
    head: headerHeight + EDGE,
    shows: showsLanding,
    flash,
    onBottom: landedBottom,
    onLanded: () => {
      engine.landed();
      newerAsk.landed();
    },
  });
  const retryScroll = useScrollRetry(list, items, landing.placementOf);
  // Whether the list follows new rows at its newest edge: while the range
  // reaches the newest message, and not yet in the render that makes it
  // so, whose rows are a page arriving at that edge and not a message.
  const [following, setFollowing] = useState(!hasNewer);
  useEffect(() => setFollowing(!hasNewer), [hasNewer]);
  // What arrives with the reader at that edge is read, so it has to come
  // into view, which Android's own following can't be left to (edgeHold).
  const lastHeld = useRef("");
  useEffect(() => {
    const several = (messages.at(-2)?.id ?? "") > lastHeld.current;
    lastHeld.current = newestHeld;
    if (Platform.OS === "android" && following && !hasNewer) edgeHold.arrived(several, atEdge);
  }, [newestHeld]);
  useEffect(() => {
    if (landOn !== null || !active) edgeHold.release();
  }, [edgeHold, landOn, active]);
  const links = useChannelLinks(server, spaceId, channelId, header);
  const mentionNames = useMentionNames(header);
  // What the viewer steps through: not a hidden row's pictures.
  const viewable = useMemo(
    () => messages.filter((message) => !isHidden(message, blocks.blocked, blocks.opened)),
    [messages, blocks.blocked, blocks.opened],
  );
  const viewer = useViewer(viewable);
  // Audio stops when the screen is covered or left, the app leaves the
  // front, or the viewer opens.
  const audio = useAudioPlayback(focused && active && !viewer.viewing);
  // Nor does it go on when the screen shows another channel in place.
  useEffect(() => () => audio.release(), [audio, channelId]);
  const previews = useLinkPreviewActions(status.origins, header?.space, actions.dismissPreview);
  // And Reply in thread pushes the thread then.
  useEffect(() => {
    const rootId = threadAfterMenu.current;
    if (menuFor || !rootId) return;
    threadAfterMenu.current = null;
    pushThread(rootId);
  }, [menuFor, pushThread]);
  // And Add to calendar opens the device's new-event screen then.
  useEffect(() => {
    const message = calendarAfterMenu.current;
    if (menuFor || !message) return;
    calendarAfterMenu.current = null;
    events.calendar(message);
  }, [menuFor, events.calendar]);
  // The poll's form, from Poll in the attach sheet or /poll in the
  // composer (with the words after it as its question), or a time poll's
  // (`times`), from Find a time or /when, held with the
  // channel and the log it was opened on: it posts there whatever the
  // screen shows by then, and goes when the screen shows another channel,
  // as the menus and the votes sheet do. The reader's own poll is
  // followed as their message is, while the form that posted it is still
  // up; one refused after the form has gone is said over the composer.
  const [pollFor, setPollFor] = useState<{
    channelId: string;
    engine: ChannelEngine;
    question: string;
    times: boolean;
  } | null>(null);
  if (pollFor && pollFor.channelId !== channelId) setPollFor(null);
  const openPollForm = useCallback(
    (question = "", times = false) => setPollFor({ channelId, engine, question, times }),
    [channelId, engine],
  );
  // The reminder's form, the same way, from Reminder in the attach sheet
  // or /remind (with the words after it as its text), held with the
  // channel it was opened on and where that is, as its subtitle and a
  // late answer name it.
  const [remindFor, setRemindFor] = useState<{
    channelId: string;
    text: string;
    where: string | null;
    place: string;
  } | null>(null);
  if (remindFor && remindFor.channelId !== channelId) setRemindFor(null);
  const placeRef = useRef<{ where: string | null; place: string }>({ where: null, place: "" });
  const openReminderForm = useCallback(
    (text: string) => setRemindFor({ channelId, text, ...placeRef.current }),
    [channelId],
  );
  const pollPosted = useCallback(() => {
    if (engine.current().log.channel.hasNewer) void engine.jumpToLatest();
    else followSend();
  }, [engine, followSend]);
  // The event's form, to create one or edit one (useEventForm).
  const eventForm = useEventForm({ channelId, engine, header, menuOpen: !!menuFor, onPosted: pollPosted, notify });
  // The reminder just set here, for its notice and Undo, which go when
  // the screen shows another channel.
  const [reminderSet, setReminderSet] = useState<(ShownReminder & { channelId: string }) | null>(null);
  if (reminderSet && reminderSet.channelId !== channelId) setReminderSet(null);
  // A command from the composer opens its form (core/commands), once its
  // keyboard has gone; by then the reader may have moved on (a thread or
  // another screen pushed over this one, a menu, a sheet or the viewer
  // opened), and
  // the command is then dropped rather than opened over that.
  const elsewhere = useRef(false);
  elsewhere.current =
    !focused ||
    !!menuFor ||
    !!pollFor ||
    !!remindFor ||
    eventForm.shown ||
    !!polls.votesMessage ||
    !!viewer.viewing;
  const openCommand = useCallback(
    (command: CommandName, text: string) => {
      if (elsewhere.current) return;
      switch (command) {
        case "poll":
          openPollForm(text);
          break;
        case "when":
          openPollForm(text, true);
          break;
        case "event":
          eventForm.openNew(text);
          break;
        case "remind":
          openReminderForm(text);
          break;
      }
    },
    [openPollForm, openReminderForm, eventForm.openNew],
  );
  const closePollForm = useCallback(() => setPollFor(null), []);
  const postPoll = useCallback(
    ({ question, options, multiple }: PollRequest) => {
      if (!pollFor) return Promise.reject(new Error("The form has gone."));
      return pollFor.engine.createPoll(question, options, multiple);
    },
    [pollFor],
  );
  const postTimePoll = useCallback(
    ({ question, times, multiple }: TimePollRequest) => {
      if (!pollFor) return Promise.reject(new Error("The form has gone."));
      return pollFor.engine.createTimePoll(question, times, multiple);
    },
    [pollFor],
  );
  const pollRefusedLate = useCallback(
    (err: unknown) => {
      if (alive.current) notify("Couldn't post the poll", errorText(err));
    },
    [notify],
  );
  const closeReminderForm = useCallback(() => setRemindFor(null), []);
  // Whether this screen is on top and uncovered, for a reminder's answer
  // that comes late (shownChannel, above, is the channel it shows): no
  // other screen pushed over it, no menu, sheet or viewer over it, and
  // no reminder form but the one that sent the request.
  const onTop = useRef(focused);
  onTop.current = focused;
  const covered = useRef(false);
  covered.current = !!menuFor || !!pollFor || eventForm.shown || !!polls.votesMessage || !!viewer.viewing;
  const remindOpen = useRef(remindFor);
  remindOpen.current = remindFor;
  const seen = (from: object) =>
    alive.current && onTop.current && !covered.current && (!remindOpen.current || remindOpen.current === from);
  const setReminder = useCallback(
    (request: ReminderRequest, shown: Date) => createReminder(server.origin, token, request, shown),
    [server.origin, token],
  );
  const undoReminder = useCallback((id: string) => deleteReminder(server.origin, token, id), [server.origin, token]);
  // A reminder the server has set: its notice here, naming where it
  // posts when the screen has moved to another channel meanwhile; a
  // system alert naming the place, with no Undo, when this screen has
  // gone or is covered. One is never set without a word.
  const reminderAnswered = useCallback(
    (from: { channelId: string; place: string }) => (set: SetReminder) => {
      if (!seen(from)) {
        Alert.alert("Reminder set", `${reminderSetText(set.remindAt, new Date(), from.place)}.`);
        return;
      }
      const here = shownChannel.current === from.channelId;
      setReminderSet({ ...set, where: here ? undefined : from.place, channelId: shownChannel.current });
    },
    [],
  );
  const reminderRefusedLate = useCallback(
    (from: { channelId: string; place: string }) => (err: unknown) => {
      const said = errorText(err);
      if (seen(from) && shownChannel.current === from.channelId) {
        notify("Couldn't set the reminder", said);
        return;
      }
      Alert.alert(`Couldn't set the reminder in ${from.place}`, said || undefined);
    },
    [notify],
  );
  const sendHere = useCallback(
    async (content: string, replyToMessageId: string, _alsoSend: boolean, attachmentIds: string[]) => {
      await send(content, { replyToMessageId, attachmentIds });
      // Sent from a range short of the newest message, the reader's own
      // message would only be held for the pill: back to the latest to
      // see it, as web's composer goes. Otherwise followSend takes them there.
      if (engine.current().log.channel.hasNewer) void engine.jumpToLatest();
      else followSend();
    },
    [send, engine, followSend],
  );

  // A mute asked for: the bell waits for the server's answer, and a
  // second tap meanwhile does nothing. Each tap turns over what the
  // header holds as it lands, not what it was drawn with.
  const [muting, setMuting] = useState(false);
  const mutingNow = useRef(false);
  const toggleMute = useCallback(() => {
    const held = engine.current().header;
    if (mutingNow.current || !held) return;
    const muted = !held.channel.muted;
    const what = held.dm ? "conversation" : "channel";
    mutingNow.current = true;
    setMuting(true);
    engine
      .muteChannel(muted)
      .catch((err) => notify(muted ? `Couldn't mute the ${what}` : `Couldn't unmute the ${what}`, errorText(err)))
      .finally(() => {
        mutingNow.current = false;
        setMuting(false);
      });
  }, [engine, notify]);

  const leave = useLeaveChannel({ server, spaceId, channelId, token, engine, focused, notify });

  // The header in every state: the way back alone until the channel is
  // known, then its title, Search where there is a space to search (a
  // direct message has none, as on web), and the bell. A channel's
  // title opens into its menu (ChannelTitleMenu), which has both too.
  const search = header?.space && !outcome ? { spaceName: header.space.name, onPress: openSearch } : undefined;
  const mute =
    header && !outcome
      ? {
          ...channelMute(header.dm ? "conversation" : "channel", header.channel.muted, !!header.space?.muted),
          pending: muting,
          onPress: toggleMute,
        }
      : undefined;
  // A conversation's title opens into its own (ConversationTitleMenu);
  // none for a channel.
  const conversationMenu = useConversationMenu({
    server,
    channelId,
    token,
    dm: header?.dm,
    myUserId: header?.myUserId,
    mute,
    focused,
    notify,
    onCopyFailed: actions.linkNotCopied,
  });
  const top = under === undefined && (
    <>
      <ScreenHeader
        onReach={onReach}
        title={
          !header ? undefined : header.dm ? (
            <ConversationTitle
              dm={header.dm}
              myUserId={header.myUserId}
              serverId={server.id}
              origin={server.origin}
              token={token}
            />
          ) : (
            <ChannelTitle channel={header.channel} spaceName={header.space?.name ?? ""} memberCount={header.memberCount} />
          )
        }
        menu={
          header && !header.dm && mute
            ? {
                name: "channel menu",
                of: channelId,
                contents: (close) => (
                  <ChannelTitleMenu
                    channel={header.channel}
                    mute={mute}
                    search={search}
                    pins={header.space ? { origin: server.origin, token, onPress: openPins } : undefined}
                    members={header.space ? { count: header.memberCount, onPress: openMembers } : undefined}
                    leave={offersLeave(header.channel, !!header.space) ? leave : undefined}
                    link={channelLink(server.origin, spaceId, channelId)}
                    onCopyFailed={actions.linkNotCopied}
                    close={close}
                  />
                ),
              }
            : conversationMenu
        }
        search={search}
        mute={mute}
      />
      <CallPill top={reach} pill={callPill} />
    </>
  );

  if (outcome) {
    return (
      // What stands in clears this screen's own header by itself.
      <View style={[styles.screen, { paddingTop: headerHeight - ownHeader }]}>
        {top}
        <ChannelOutcome outcome={outcome} server={server} spaceId={spaceId} onRetry={retry} />
      </View>
    );
  }
  if (!header || !blocks.ready) {
    return (
      <View style={styles.screen}>
        {top}
        <ActivityIndicator style={[styles.center, { marginTop: 24 + headerHeight }]} color={theme.textMuted} />
      </View>
    );
  }

  const { space, channel, myUserId } = header;
  placeRef.current = {
    where: header.dm ? null : headerPlace(header),
    place: reminderPlace({
      conversation: !!header.dm,
      notes: !!header.dm && dmIsNotes(header.dm),
      name: headerPlace(header),
    }),
  };
  const { hasOlder } = log.channel;
  // A system message's menu is a moderator's alone (SystemMenu); for
  // anyone else a long press on one does nothing.
  const moderates = !!space && canDeleteAnyMessage(space);
  // Where the reader may pin: in a space, with manage_channels, as web
  // decides it. Never in a direct message.
  const pins = !!space && canManageChannels(space);
  const pollMay = menuMessage
    ? pollPermissions({ message: menuMessage, myUserId, inSpace: !!space, canModerate: moderates, canPin: pins })
    : undefined;
  const eventMay = menuMessage
    ? eventPermissions({ message: menuMessage, myUserId, canModerate: moderates, canPin: pins, now: new Date() })
    : undefined;
  const menuEvent = menuMessage && scheduledEventOf(menuMessage);
  // Report message on someone else's message, poll or event in a space, as web
  // decides it.
  const report =
    menuMessage && space && canReportMessage(menuMessage, { id: myUserId }, channel)
      ? {
          serverId: server.id,
          spaceName: space.name,
          onSent: actions.reportSent,
          onLateFailure: actions.reportFailedLate,
        }
      : undefined;
  // Hide message, on a row by someone blocked that the reader opened.
  const hide =
    menuMessage && isByBlocked(menuMessage, blocks.blocked) ? () => blocks.hide(menuMessage.id) : undefined;

  return (
    <View style={styles.screen}>
      {top}
      <ComposerDock
        notice={actions.notice}
        standing={
          reminderSet && (
            <ReminderNotice
              key={reminderSet.id}
              set={reminderSet}
              undo={undoReminder}
              onDone={() => setReminderSet(null)}
            />
          )
        }
        list={(clearance) => (
          <MessageContexts links={links} previews={previews} view={viewer.open} audio={audio} cells={landing.cells}>
            <FlatList
              // A replaced range is another list: the list keeps what it knew
              // of the rows before, and would scroll and hold its place by it.
              key={mount}
              ref={list}
              inverted
              CellRendererComponent={RowCell}
              onLayout={landing.onListLayout}
              // Opening on a row, the whole page is drawn at once, unseen until
              // the row is placed (useLanding).
              initialNumToRender={landing.unseen ? items.length : undefined}
              style={landing.unseen ? styles.unseen : undefined}
              data={items}
              keyExtractor={(item) => item.key}
              renderItem={({ item }) =>
                item.kind === "poll" ? (
                  <PollRow
                    message={item.message}
                    myUserId={myUserId}
                    origin={server.origin}
                    token={token}
                    flashed={item.message.id === flashId}
                    opened={item.opened}
                    onVote={gonePartner ? undefined : polls.vote}
                    onViewVotes={polls.viewVotes}
                    onLongPress={actions.openMenu}
                  />
                ) : item.kind === "scheduledEvent" ? (
                  <EventRow
                    message={item.message}
                    myUserId={myUserId}
                    origin={server.origin}
                    token={token}
                    rooms={header.rooms}
                    voiceOn={!!space?.voiceEnabled}
                    flashed={item.message.id === flashId}
                    opened={item.opened}
                    onAnswer={gonePartner ? undefined : events.answer}
                    onJoin={events.join}
                    onOpenLink={events.openLink}
                    onOpenAddress={events.openAddress}
                    onAddToCalendar={events.calendar}
                    onLongPress={actions.openMenu}
                  />
                ) : item.kind === "eventLine" ? (
                  <EventLineRow
                    message={item.message}
                    rooms={header.rooms}
                    voiceOn={!!space?.voiceEnabled}
                    news={item.message.reference && news.get(item.message.reference.messageId)}
                    flashed={item.message.id === flashId}
                    onJoin={events.join}
                    onOpenLink={events.openLink}
                    onJumpTo={jumpToMessage}
                    onLongPress={moderates ? actions.openMenu : undefined}
                  />
                ) : item.kind === "reminder" ? (
                  <ReminderRow
                    message={item.message}
                    myUserId={myUserId}
                    flashed={item.message.id === flashId}
                    opened={item.opened}
                    onLongPress={actions.openMenu}
                  />
                ) : item.kind === "blocked" ? (
                  <BlockedMessage
                    message={item.message}
                    origin={server.origin}
                    token={token}
                    blocked={blocks.blocked}
                    flashed={item.message.id === flashId}
                    onShow={blocks.show}
                    onOpenThread={openThread}
                  />
                ) : item.kind === "system" ? (
                  <SystemRow
                    message={item.message}
                    onLongPress={moderates ? actions.openMenu : undefined}
                    onJumpTo={jumpToMessage}
                  />
                ) : item.kind === "message" ? (
                  <MessageRow
                    message={item.message}
                    continued={item.continued}
                    myUserId={myUserId}
                    origin={server.origin}
                    token={token}
                    onLongPress={actions.openMenu}
                    onOpenThread={openThread}
                    onOpenOrigin={openOrigin}
                    onReact={gonePartner ? undefined : actions.reactTo}
                    target={actions.targetOf(item.message) ?? (item.message.id === flashId ? "focus" : undefined)}
                    opened={item.opened}
                    blocked={blocks.blocked}
                  />
                ) : item.kind === "day" || item.kind === "new" ? (
                  <Divider label={item.label} fresh={item.kind === "new"} />
                ) : null
              }
              // Pages for the screen on top only: a channel under a thread is
              // laid out afresh when its range is replaced, and would page
              // from wherever it was.
              onEndReached={focused ? older : undefined}
              onEndReachedThreshold={0.5}
              // Upside down, the start is the newest edge: the page below it
              // while the range stops short of the newest message.
              onStartReached={focused ? newerAsk.reached : undefined}
              onStartReachedThreshold={NEAR}
              onScrollToIndexFailed={retryScroll}
              // Away from the newest message once scrolled further from the
              // bottom edge than the list follows new rows from.
              // Every frame: Android drops a throttled event for good, and the
              // last one, back at the edge after a row arrives, must get here.
              onScroll={(event) => {
                const { contentOffset, layoutMeasurement } = event.nativeEvent;
                setAway(contentOffset.y > AT_LATEST);
                newerAsk.scrolled(contentOffset.y, layoutMeasurement.height);
                landing.onScrolled();
              }}
              scrollEventThrottle={16}
              onContentSizeChange={edgeHold.resized}
              onScrollBeginDrag={edgeHold.dragStarted}
              onScrollEndDrag={edgeHold.dragEnded}
              // Scrolling leaves the keyboard, and so the composer's card, in
              // place. On iOS a drag down into the keyboard puts it away,
              // the card riding down on it (ComposerDock's avoiding view
              // follows a dragged keyboard). Android has no such drag: the
              // back gesture puts the keyboard away.
              keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "none"}
              // Drawn upside down, so the top padding is the bottom edge: the
              // list scrolls under the composer, and its newest message clears
              // it; the bottom padding is the top edge, under the header.
              contentContainerStyle={{ paddingTop: EDGE + clearance, paddingBottom: EDGE + headerHeight }}
              // Rows in view stay put when that padding changes (the composer
              // growing a line) and when a row arrives, unless the reader is at
              // the newest edge, where the list follows it; not while the range
              // stops short of the newest message, where a newer page landing
              // at that edge would snap to its end and ask for the next. The
              // last such page too: the list follows only from the render after
              // the one that brought it (`following`). Nor while a list opening
              // on a row is unseen: the composer's height as first measured
              // moves that padding, and Android would then scroll the list to
              // its newest edge over some frames, undoing the landing made
              // meanwhile.
              maintainVisibleContentPosition={{
                minIndexForVisible: 0,
                autoscrollToTopThreshold: following && !hasNewer && !landing.unseen ? FOLLOWS_WITHIN : undefined,
              }}
              ListHeaderComponent={
                state.loadingNewer ? (
                  <ActivityIndicator style={styles.edge} color={theme.textMuted} />
                ) : hasNewer && state.newerFailedAt !== null ? (
                  <PageRetry onPress={engine.retryNewer} />
                ) : undefined
              }
              ListFooterComponent={
                loadingOlder ? (
                  <ActivityIndicator style={styles.edge} color={theme.textMuted} />
                ) : !hasOlder ? (
                  <Text style={styles.beginning}>
                    {messages.length === 0 ? "No messages yet. " : ""}
                    {headerBeginning(header)}
                  </Text>
                ) : state.olderFailedAt !== null ? (
                  <PageRetry onPress={engine.retryOlder} />
                ) : undefined
              }
            />
          </MessageContexts>
        )}
        corner={
          // Back to the latest message: a scroll while the range reaches it,
          // the newest page again while it doesn't. Either reads what
          // arrived meanwhile: the scroll here, that page as it comes.
          <JumpToLatest
            shown={away || hasNewer}
            count={unseen}
            onPress={() => {
              if (hasNewer) {
                void engine.jumpToLatest();
                return;
              }
              setSeen({ ...seenRange, to: newestHeld });
              list.current?.scrollToOffset({ offset: 0, animated: true });
            }}
          />
        }
        composer={
          posting ? (
            <Composer
              ref={actions.composer}
              key={channelId}
              place={headerPlace(header)}
              textChannel={!!space && channel.kind === ChannelKind.TEXT}
              onCommand={openCommand}
              mentionNames={mentionNames}
              origin={server.origin}
              token={token}
              draftAddress={{ serverId: server.id, accountId: myUserId, channelId }}
              onRestoreQuote={actions.restoreQuote}
              send={sendHere}
              upload={engine.upload}
              cancelUpload={engine.cancelUpload}
              maxUploadBytes={status.maxUploadBytes}
              uploadPartBytes={status.uploadPartBytes}
              playback={audio}
              focused={focused && !viewer.viewing}
              edit={edit}
              replyTo={actions.replyTo}
              onCancelReply={actions.cancelReply}
              onReply={actions.reply}
              editing={actions.editing}
              onEditDone={actions.endEdit}
            />
          ) : gonePartner ? (
            <AccountClosed name={headerPlace(header)} deleted={gonePartner.deleted} />
          ) : (
            <PostingClosed place={headerPlace(header)} />
          )
        }
      />
      <MessageContexts links={links} previews={previews}>
        {menuMessage && pollMay && isPollRow(menuMessage) ? (
          <PollMenu
            message={menuMessage}
            myUserId={myUserId}
            origin={server.origin}
            token={token}
            link={messageLink(server.origin, spaceId, menuMessage)}
            onCopyFailed={actions.linkNotCopied}
            onPin={pollMay.pin ? () => actions.togglePin(menuMessage) : undefined}
            onClosePoll={pollMay.close && !gonePartner ? () => polls.close(menuMessage) : undefined}
            onDelete={pollMay.delete ? () => polls.deletePoll(menuMessage) : undefined}
            onHide={hide}
            report={report}
            onClose={actions.closeMenu}
          />
        ) : menuMessage && eventMay && menuEvent ? (
          <EventMenu
            message={menuMessage}
            myUserId={myUserId}
            origin={server.origin}
            token={token}
            rooms={header.rooms}
            voiceOn={!!space?.voiceEnabled}
            link={messageLink(server.origin, spaceId, menuMessage)}
            onCopyFailed={actions.linkNotCopied}
            onAddToCalendar={
              takesAnswers(eventState(menuEvent, new Date()))
                ? () => {
                    calendarAfterMenu.current = menuMessage;
                  }
                : undefined
            }
            onPin={eventMay.pin ? () => actions.togglePin(menuMessage) : undefined}
            onEdit={eventMay.edit && !gonePartner ? () => eventForm.editAfterMenu(menuMessage) : undefined}
            onCancel={eventMay.cancel && !gonePartner ? () => events.cancelEvent(menuMessage) : undefined}
            onDelete={eventMay.delete ? () => events.deleteEvent(menuMessage) : undefined}
            onHide={hide}
            report={report}
            onClose={actions.closeMenu}
          />
        ) : menuMessage && isReminderRow(menuMessage) ? (
          <ReminderMenu
            message={menuMessage}
            myUserId={myUserId}
            onDelete={
              mayDeleteReminder({ message: menuMessage, myUserId, inSpace: !!space, canModerate: moderates })
                ? () => actions.deleteReminder(menuMessage)
                : undefined
            }
            onHide={hide}
            onClose={actions.closeMenu}
          />
        ) : menuMessage?.event ? (
          <SystemMenu
            message={menuMessage}
            onDelete={() => actions.deleteSystem(menuMessage)}
            onClose={actions.closeMenu}
          />
        ) : menuMessage ? (
          <MessageMenu
            message={menuMessage}
            myUserId={myUserId}
            canModerate={moderates}
            origin={server.origin}
            token={token}
            link={messageLink(server.origin, spaceId, menuMessage)}
            onReact={gonePartner ? undefined : (emoji) => actions.reactTo(menuMessage, emoji)}
            onCopyFailed={actions.linkNotCopied}
            onThread={
              // As web's: where the reader may start one, and not on a reply
              // also sent here, which is in a thread already. None where
              // nobody may post (a deleted or deactivated partner, readOnlyPartner).
              posting && canStartThreads(space, channel) && !menuMessage.threadRootId
                ? () => {
                    threadAfterMenu.current = menuMessage.id;
                  }
                : undefined
            }
            onPin={
              // As web's: where the reader manages channels, and not on a
              // reply also sent here; never in a thread.
              pins && !menuMessage.threadRootId
                ? () => actions.togglePin(menuMessage)
                : undefined
            }
            onQuote={posting ? () => actions.quote(menuMessage) : undefined}
            onEdit={posting ? () => actions.startEdit(menuMessage) : undefined}
            onDelete={() => actions.deleteMessage(menuMessage)}
            onHide={hide}
            report={report}
            onClose={actions.closeMenu}
          />
        ) : null}
      </MessageContexts>
      {/* Kept open should posting close meanwhile: the server's refusal
          is then said in it, with what was typed. */}
      {pollFor?.times && (
        <TimePollForm
          key={pollFor.channelId}
          channelId={pollFor.channelId}
          question={pollFor.question}
          onPost={postTimePoll}
          onPosted={pollPosted}
          onLateFailure={pollRefusedLate}
          onClose={closePollForm}
        />
      )}
      {pollFor && !pollFor.times && (
        <PollForm
          key={pollFor.channelId}
          channelId={pollFor.channelId}
          question={pollFor.question}
          onPost={postPoll}
          onPosted={pollPosted}
          onLateFailure={pollRefusedLate}
          onClose={closePollForm}
        />
      )}
      {eventForm.form}
      {remindFor && (
        <ReminderForm
          key={remindFor.channelId}
          channelId={remindFor.channelId}
          where={remindFor.where}
          text={remindFor.text}
          names={mentionNames}
          origin={server.origin}
          token={token}
          create={setReminder}
          onSet={reminderAnswered(remindFor)}
          onLateFailure={reminderRefusedLate(remindFor)}
          onClose={closeReminderForm}
        />
      )}
      {polls.votesMessage && (
        <PollVotes
          message={polls.votesMessage}
          myUserId={myUserId}
          origin={server.origin}
          token={token}
          onClose={polls.closeVotes}
        />
      )}
      {viewer.viewing && (
        <Viewer
          key={itemKey(viewer.viewing.items[viewer.viewing.index])}
          items={viewer.viewing.items}
          start={viewer.viewing.index}
          origin={server.origin}
          token={token}
          onClose={viewer.close}
        />
      )}
    </View>
  );
}

// How far from the bottom edge the reader still counts as at the newest
// message: the list follows a new row from this near, and the jump back
// shows from further. Android compares the list's threshold with its
// scroll position in pixels, not points as iOS does, so it is given the
// same distance in pixels: otherwise it would follow only from much
// nearer, and a row that arrived in between would be read out of sight.
const AT_LATEST = 80;
const FOLLOWS_WITHIN = Platform.OS === "android" ? PixelRatio.getPixelSizeForLayoutSize(AT_LATEST) : AT_LATEST;

// The room between the list's first and last rows and what floats over
// its ends.
const EDGE = 12;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.surface,
    },
    center: {
      marginTop: 24,
    },
    edge: {
      marginVertical: 16,
    },
    // A list opening on a row, until the row is placed.
    unseen: { opacity: 0 },
    beginning: {
      marginHorizontal: 16,
      marginVertical: 16,
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
  });
}
