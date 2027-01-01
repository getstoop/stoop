import { blockView, isByBlocked, isHidden } from "@stoop/core/blocks";
import { headerPlace } from "@stoop/core/channelHeader";
import { isShown, threadItems } from "@stoop/core/channelLog";
import type { Landing } from "@stoop/core/channelScreen";
import { firstNewMessageId, type GroupedRow, threadRows } from "@stoop/core/grouping";
import { canDeleteAnyMessage, canReportMessage } from "@stoop/core/permissions";
import { threadRepliesClosed } from "@stoop/core/threadReplies";
import { useIsFocused, useRouter } from "expo-router";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Platform, StyleSheet, Text, View } from "react-native";
import { errorText } from "../../api/errors";
import { useServerStatus } from "../../api/instance";
import { threadMessageLink } from "../../api/shareLinks";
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
import AccountClosed from "../Channel/AccountClosed";
import { AT_LATEST, FOLLOWS_WITHIN } from "../Channel/atLatest";
import BlockedMessage from "../Channel/BlockedMessage";
import CallPill, { useCallPill } from "../Channel/CallPill";
import ChannelOutcome from "../Channel/ChannelOutcome";
import PageRetry from "../Channel/PageRetry";
import Composer from "../Channel/Composer";
import ComposerDock from "../Channel/ComposerDock";
import Divider from "../Channel/Divider";
import JumpToLatest from "../Channel/JumpToLatest";
import MessageMenu from "../Channel/MessageMenu";
import MessageRow from "../Channel/MessageRow";
import { showsLanding } from "../Channel/landing";
import { createNewerAsk, NEAR } from "../Channel/newerAsk";
import ScreenHeader, { useHeaderClearance, useHeaderReach } from "../Channel/ScreenHeader";
import SystemRow from "../Channel/SystemRow";
import { readOnlyPartner } from "../Channel/readOnlyPartner";
import { newestToRead } from "../Channel/readPass";
import { reveals } from "../Channel/reveals";
import { threadMute } from "../Channel/headerActions";
import TypingLine from "../Channel/TypingLine";
import { useChannelLinks } from "../Channel/useChannelLinks";
import Unavailable from "../Channel/Unavailable";
import { newCount, nextSeen, type Seen } from "../Channel/unseen";
import { useChannelLog } from "../Channel/useChannelLog";
import { useEdgeHold } from "../Channel/useEdgeHold";
import { useFlash } from "../Channel/useFlash";
import { useFollowSend } from "../Channel/useFollowSend";
import { useLanding } from "../Channel/useLanding";
import { useMentionNames } from "../Channel/useMentionNames";
import { useMessageActions } from "../Channel/useMessageActions";
import { useOpenLinkedMessage } from "../Channel/useOpenLinkedMessage";
import { useScrollRetry } from "../Channel/useScrollRetry";
import { countAndNewLabel, newUnderHead } from "./countLine";
import { logWhileDeleting, mayDeleteThread, rootStands } from "./deleteThread";
import { focusMove } from "./focusMove";
import ThreadHead from "./ThreadHead";
import ThreadTitle from "./ThreadTitle";
import { useThreadRead } from "./useThreadRead";

// A thread, pushed over its channel: the root at the top, ruled off, how
// many replies it has, and the replies under it, newest at the bottom,
// older ones loading as the reader scrolls up, the root shown once
// nothing older is left. It shares the channel's log (useChannelLog with
// the root's id), so a reply, an edit or a deletion of a reply or of the
// root lands here as it does in the channel; a root deleted while
// replies live stays as the channel's placeholder. It opens at the "New"
// line above the first reply the reader hadn't read, by their marker in
// the thread as it opened (core/channelScreen `newAfter`), on the page
// around that marker when more is new than the newest page holds, or the
// oldest page of a thread they never read (api/openingPage
// openingReplies): newer replies then load as they scroll down. Away from
// the newest reply, or while the replies loaded stop short of it, the
// channel's button takes the reader to it and counts what arrives out of
// view (JumpToLatest, unseen.ts). It marks the thread read while it is on
// screen with the app open, by the channel's rule (readPass): whole once
// the replies loaded pass the reader's marker, or, in one they never read,
// reach the newest; and a reply that arrives out of view stays unread
// until they are back at the newest, and rings as it would with the
// thread off screen, where one that lands in view rings nothing. Opened
// on a reply (`focusId`: one also sent to the channel, or one the channel
// was opened at), it lands on that reply instead, ringed for a moment
// (useFlash): the engine opens it on the page that holds the reply, and one
// not among the replies all the same is gone to as below. A notification or a
// link tapped for another reply while it is open takes it there, as it
// takes the channel to a message (focusMove.ts): the page around the
// reply is loaded first where the range doesn't hold it.
// The composer replies in the thread, and to the channel as well when
// asked (Composer `inThread`); a deleted root or an announcement channel
// takes no replies, and a line says so in its place, as on web (a
// one-to-one conversation with a deleted or deactivated account the
// channel's card, AccountClosed; with no
// Quote in reply or Edit message in its menu, and a quote or an edit
// begun dropped as it closes; web edits inline there, this screen not yet). A long
// press on the root or a reply opens the channel's menu, with no Reply
// in thread since everything here is in it already; Quote in reply and
// Edit message act on this composer (useMessageActions, as the
// channel's). On the root, a moderator of the space also has Delete
// thread (deleteThread.ts), which takes the root and every reply, as
// web's thread panel does: once the server has answered, the screen
// closes back to the channel, and a refusal is said over the composer.
// A tap on a picture opens the viewer over the thread,
// stepping through its pictures. The header's bell mutes the thread, or unmutes it, as
// web's thread panel does: once it has replies, and only where its
// channel isn't muted, which silences it already. Before the bell, Search
// pushes the space's search screen narrowed to the thread's channel, as
// the channel's header does. While the app is in a call, the call pill
// floats under the header, as the channel's (CallPill). In a space, the
// root and each reply by someone the reader blocked is a placeholder, as
// in the channel (BlockedMessage, useBlockedRows): Show opens the one,
// Hide message in its menu puts it back, and what is opened here is
// forgotten when the screen is left. Nothing is drawn, decided or read
// before the server's block list has answered.

// The room over and under the rows.
const EDGE = 12;

const noop = () => {};

export default function Thread({
  server,
  spaceId,
  channelId,
  rootId,
  focusId,
}: {
  server: SavedServer;
  spaceId: string;
  channelId: string;
  rootId: string;
  focusId?: string;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  // The header floats over the list (ScreenHeader), so the list
  // and the spinner in its place clear it by this much.
  const ownHeader = useHeaderClearance();
  // The call pill starts where the header ends as drawn.
  const { reach, onReach } = useHeaderReach();
  const callPill = useCallPill();
  const pill = callPill.clearance;
  const headerHeight = pill ? reach + pill : ownHeader;
  const router = useRouter();
  const focused = useIsFocused();
  const status = useServerStatus(server.origin);
  const { state, engine } = useChannelLog(server, spaceId, channelId, rootId, focusId);
  const { header, outcome, token, threads } = state;
  // The log drawn from: the live one, but for this screen's own Delete
  // thread, which keeps the thread as it last stood while it is out and
  // as the screen closes after it (deleteThread.ts).
  const [deletingRoot, setDeletingRoot] = useState<string | null>(null);
  const standing = useRef<{ rootId: string; log: typeof state.log } | null>(null);
  if (rootStands(state.log, rootId)) standing.current = { rootId, log: state.log };
  const log = logWhileDeleting({
    live: state.log,
    standing: standing.current?.rootId === rootId ? standing.current.log : undefined,
    rootId,
    deleting: deletingRoot === rootId,
  });
  const thread = threads[rootId];
  const view = log.threads[rootId];
  const active = useAppActive();
  const list = useRef<FlatList<GroupedRow>>(null);
  const followSend = useFollowSend(list);
  const { flashId, flash } = useFlash();

  const held = log.rows.get(rootId);
  const root = held && isShown(held) ? held : undefined;
  const items = threadItems(log, rootId);
  const replies = useMemo(() => (root ? items.slice(1) : items), [root, items]);
  const opened = !!view && view.generation > 0;
  // Who is hidden here, and which of their rows the reader opened: in a
  // space's thread only.
  const blocks = useBlockedRows(server.id, rootId, spaceId !== "");

  // The "New" line goes by the reader's marker as the thread opened: the
  // read that follows moves the one the root holds.
  const firstNew = useMemo(
    () => firstNewMessageId(replies, thread?.newAfter ?? null, header?.myUserId),
    [replies, thread?.newAfter, header?.myUserId],
  );
  // Where the list lands, decided when the replies first show: on
  // the reply the thread was opened on, ringed for a moment, if it is
  // among them, or else on the "New" line; null for neither, and once it
  // has landed.
  const [landOn, setLandOn] = useState<Landing | null | undefined>(undefined);
  const decided = landOn !== undefined;
  // And once open, on another reply its route comes to name, as the
  // channel goes to a message (focusMove.ts).
  const [goneTo, setGoneTo] = useState(focusId);
  const move = focusMove(focusId, goneTo, replies);
  if (!decided && opened && root && header && blocks.ready) {
    if (focusId && replies.some((reply) => reply.id === focusId)) {
      setLandOn({ id: focusId });
      setGoneTo(focusId);
    } else {
      setLandOn(firstNew ? { newLine: true } : null);
      // A reply named that isn't here (the thread was open already on
      // another screen, or the reply is gone) is still to go to: the
      // page around it is asked for below.
      if (focusId !== rootId) setGoneTo(undefined);
    }
  } else if (decided && move.do === "land") {
    setLandOn({ id: move.id });
    setGoneTo(move.id);
  }

  // Newest first, for a list drawn from the bottom up.
  const rows = useMemo(
    () => (decided ? threadRows(replies, firstNew, blocks.blocked, blocks.opened).reverse() : []),
    [decided, replies, firstNew, blocks.blocked, blocks.opened],
  );
  // The landing, made as the channel's (useLanding), and newer pages asked
  // for as the reader scrolls down from it (newerAsk). A range replaced,
  // and the first one shown, is a list of its own (`mount`).
  const hasNewer = !!view?.hasNewer;
  const mount = decided ? `${rootId}/${view?.generation}` : "";
  // Whether the reader has scrolled up from the newest reply, by the list
  // they did it in: one that takes its place starts at its newest edge.
  const [awayIn, setAwayIn] = useState<string | null>(null);
  const away = awayIn === mount;
  // How far they have seen the thread, as the channel's (unseen.ts).
  const newestHeld = view?.newestId ?? "";
  const atEdge = !away && landOn === null;
  const [heldSeen, setSeen] = useState<Seen>({ mount: "", live: false, to: "" });
  const seenRange = nextSeen(heldSeen, {
    mount,
    live: !hasNewer,
    newestId: newestHeld,
    atEdge,
  });
  if (seenRange !== heldSeen) setSeen(seenRange);
  // As the channel's: the list follows new replies at its newest edge, and
  // is held there while they are drawn.
  const { edgeHold, following, atLatest } = useEdgeHold({
    list,
    mount,
    messages: replies,
    newestId: newestHeld,
    hasNewer,
    atEdge,
    landing: landOn !== null,
    active,
  });
  // A reply arriving here rings nothing if this screen reveals it, as in
  // a channel (reveals.ts).
  useFocusedPlace(
    {
      serverId: server.id,
      channelId,
      threadRootId: rootId,
      reveals: (messageId) =>
        reveals(messageId, { loaded: decided, seenTo: seenRange.to, hasNewer, atEdge, holding: edgeHold.holding() }),
    },
    focused && active,
  );
  const readTo = root?.thread?.lastReadMessageId ?? "";
  const newestId = useMemo(() => newestToRead(replies, "", seenRange.to), [replies, seenRange.to]);
  useClearedToMarker({ serverId: server.id, threadRootId: rootId }, readTo, focused && active);
  useThreadRead({
    engine,
    rootId,
    header,
    loaded: decided,
    newestId,
    readTo,
    hasNewer,
    onScreen: focused && active,
  });
  // What the jump control counts.
  const myId = decided ? header?.myUserId : undefined;
  const lastAtOpening = thread?.lastAtOpening ?? "";
  const unseen = useMemo(
    () =>
      myId !== undefined
        ? newCount(log.rows, seenRange.to, readTo, lastAtOpening, myId, blocks.blocked, (row) => row.threadRootId === rootId)
        : 0,
    [log.rows, seenRange.to, readTo, lastAtOpening, myId, blocks.blocked, rootId],
  );
  const newerAsk = useMemo(() => createNewerAsk(() => void engine.newerReplies(rootId)), [engine, rootId, mount]);
  const landing = useLanding({
    list,
    rows,
    landOn: landOn ?? null,
    mount,
    ready: decided && !!root,
    onTop: focused,
    head: headerHeight + EDGE,
    shows: showsLanding,
    flash,
    onBottom: noop,
    onLanded: () => {
      setLandOn(null);
      newerAsk.landed();
    },
  });
  const retryScroll = useScrollRetry(list, rows, landing.placementOf);

  const shown = useMemo(() => (root ? [root, ...replies] : replies), [root, replies]);
  // Why the thread takes no replies, if it doesn't: then there is no
  // composer, and nothing to quote or edit into.
  const closed = header ? threadRepliesClosed(header.channel, root) : null;
  // A one-to-one conversation with someone whose account is deleted or
  // deactivated takes no replies either, nor reactions: the channel's
  // card stands in (AccountClosed).
  const gonePartner = header ? readOnlyPartner(header.dm, header.myUserId) : undefined;
  const replying = !closed && !gonePartner;
  const actions = useMessageActions({
    scope: rootId,
    shown,
    log,
    gone: !!outcome,
    opened,
    engine,
    focused,
    composing: replying,
    list,
    items: rows,
    onScrollToRow: edgeHold.release,
  });
  const { send, edit, muteThread } = engine;
  const links = useChannelLinks(server, spaceId, channelId, header, true);
  const mentionNames = useMentionNames(header);
  // What the viewer steps through: not a hidden row's pictures.
  const viewable = useMemo(
    () => shown.filter((message) => !isHidden(message, blocks.blocked, blocks.opened)),
    [shown, blocks.blocked, blocks.opened],
  );
  const viewer = useViewer(viewable);
  // Audio stops when the screen is covered or left, the app leaves the
  // front, or the viewer opens.
  const audio = useAudioPlayback(focused && active && !viewer.viewing);
  // Nor does it go on when the screen shows another thread in place.
  useEffect(() => () => audio.release(), [audio, rootId]);
  // A linked reply of this thread is gone to as one its route names, and
  // again when it is the one named already.
  const goToReply = useCallback(
    (replyId: string) => {
      if (replyId === focusId) setGoneTo(undefined);
      else router.setParams({ focus: replyId });
    },
    [focusId, router],
  );
  const openLinked = useOpenLinkedMessage(server, channelId, goToReply, rootId);
  const previews = useLinkPreviewActions({
    serverId: server.id,
    origins: status.origins,
    space: header?.space,
    dismiss: actions.dismissPreview,
    openMessage: openLinked,
    openFailed: actions.linkNotOpened,
  });
  // A mute asked for: the bell waits for the server's answer, as web's,
  // and a second tap meanwhile does nothing. Each tap turns over what
  // the log holds as it lands, not what the header was drawn with.
  const [muting, setMuting] = useState(false);
  const mutingNow = useRef(false);
  const { notify } = actions;
  // The page around a reply to go to that isn't loaded: once it is, the
  // reply is landed on in the same render (above). It is wanted until
  // another reply is named, this one comes some other way, or the reader
  // goes to the newest instead (`dropLoad`).
  const loadFor = decided && move.do === "load" ? move.id : null;
  useEffect(() => {
    if (!loadFor) return;
    let wanted = true;
    void engine.repliesAround(rootId, loadFor, () => wanted).then((outcome) => {
      if (!wanted || outcome === "found" || outcome === "superseded") return;
      setGoneTo(loadFor);
      if (outcome === "missing") notify("Couldn't find that message");
      else notify("Couldn't open that message");
    });
    return () => {
      wanted = false;
    };
  }, [engine, rootId, loadFor, notify]);
  const dropLoad = useCallback(() => setGoneTo(focusId), [focusId]);
  const toggleMute = useCallback(() => {
    if (mutingNow.current) return;
    const muted = !engine.current().log.rows.get(rootId)?.thread?.muted;
    mutingNow.current = true;
    setMuting(true);
    muteThread(rootId, muted)
      .catch((err) => notify(muted ? "Couldn't mute the thread" : "Couldn't unmute the thread", errorText(err)))
      .finally(() => {
        mutingNow.current = false;
        setMuting(false);
      });
  }, [engine, muteThread, rootId, notify]);
  // Delete thread, confirmed already: nothing changes before the server
  // answers, and a second one meanwhile does nothing. Once it has gone
  // the screen closes back to the channel, only if it is still mounted,
  // on top and on this thread: the log is shared with the channel under
  // it, so an answer landing after the reader left must close nothing.
  // The latch and the thread as it stood are kept as it closes, so
  // nothing closes twice. A refusal is said here alone, never on a
  // screen the reader has moved to.
  const deletingThread = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const onTop = useRef({ focused, rootId });
  onTop.current = { focused, rootId };
  const { removeThread } = engine;
  const deleteThread = useCallback(() => {
    if (deletingThread.current) return;
    deletingThread.current = true;
    setDeletingRoot(rootId);
    const here = () => mounted.current && onTop.current.rootId === rootId;
    const settle = () => {
      deletingThread.current = false;
      if (mounted.current) setDeletingRoot((current) => (current === rootId ? null : current));
    };
    removeThread(rootId).then(
      (deleted) => {
        if (deleted && here() && onTop.current.focused) router.back();
        else settle();
      },
      (err) => {
        settle();
        if (here()) notify("Couldn't delete the thread", errorText(err));
      },
    );
  }, [removeThread, rootId, router, notify]);
  const sendHere = useCallback(
    async (content: string, replyToMessageId: string, alsoSend: boolean, attachmentIds: string[]) => {
      await send(content, { replyToMessageId, threadRootId: rootId, alsoSendToChannel: alsoSend, attachmentIds });
      dropLoad();
      // As the channel's: from a range short of the newest reply, the
      // newest page again, so that the reader sees their own.
      if (engine.current().log.threads[rootId]?.hasNewer) void engine.latestReplies(rootId);
      else followSend();
    },
    [send, engine, rootId, followSend, dropLoad],
  );

  // The header in every state, the channel once it is known, Search once
  // the space is, and the bell once the thread is on screen (with the
  // dock, where a refusal is said) with a summary to mute.
  const summary = !outcome && !thread?.outcome && decided ? root?.thread : undefined;
  const pushOnce = usePushOnce();
  const openSearch = useCallback(
    () =>
      pushOnce(() =>
        router.push({ pathname: "/s/[id]/space/[spaceId]/search", params: { id: server.id, spaceId, c: channelId } }),
      ),
    [pushOnce, router, server.id, spaceId, channelId],
  );
  // Muted says a summary is there, so a change to either is a change here.
  const muted = summary?.muted;
  const title = (
    <>
      <ScreenHeader
        onReach={onReach}
        title={
          <ThreadTitle
            channel={header?.channel}
            spaceName={header?.space?.name ?? ""}
            conversation={header?.dm ? headerPlace(header) : undefined}
          />
        }
        // A direct message has no space to search, as on web.
        search={header?.space ? { spaceName: header.space.name, onPress: openSearch } : undefined}
        mute={
          header && muted !== undefined
            ? { ...threadMute(muted, header.channel.muted), pending: muting, onPress: toggleMute }
            : undefined
        }
      />
      <CallPill top={reach} pill={callPill} />
    </>
  );
  const retryOpen = () => {
    if (outcome === "failed") engine.retry();
    engine.retryThread(rootId);
  };
  if (outcome === "ended" || outcome === "gone") {
    return (
      <Screen title={title} clear={headerHeight - ownHeader}>
        <ChannelOutcome outcome={outcome} server={server} spaceId={spaceId} onRetry={retryOpen} />
      </Screen>
    );
  }
  if (thread?.outcome === "gone" || (held && !root)) {
    return (
      <Screen title={title} clear={headerHeight - ownHeader}>
        <Unavailable message="This thread isn't available any more." />
      </Screen>
    );
  }
  if (outcome === "failed" || thread?.outcome === "failed") {
    return (
      <Screen title={title} clear={headerHeight - ownHeader}>
        <ChannelOutcome outcome="failed" server={server} spaceId={spaceId} onRetry={retryOpen} />
      </Screen>
    );
  }
  if (!header || !decided || !root) {
    return (
      <Screen title={title}>
        <ActivityIndicator style={[styles.center, { marginTop: 24 + headerHeight }]} color={theme.textMuted} />
      </Screen>
    );
  }

  const { space, channel, myUserId } = header;
  // The root heads the list once nothing older is left to load.
  const atTop = !view?.hasOlder;
  // The "New" line right under the head's count is one divider with it.
  const countedNew = newUnderHead(rows, atTop && !thread?.loadingOlder);
  const { menuMessage } = actions;
  const replyCount = root.thread?.replyCount ?? 0;

  return (
    <Screen title={title}>
      <ComposerDock
        notice={actions.notice}
        typing={<TypingLine serverId={server.id} header={header} threadRootId={rootId} />}
        list={(clearance) => (
          <MessageContexts links={links} previews={previews} view={viewer.open} audio={audio} cells={landing.cells}>
            <FlatList
              key={mount}
              ref={list}
              inverted
              CellRendererComponent={RowCell}
              onLayout={landing.onListLayout}
              // Opening on a row, the whole page is drawn at once, unseen
              // until the row is placed (useLanding).
              initialNumToRender={landing.unseen ? rows.length : undefined}
              style={landing.unseen ? styles.unseen : undefined}
              data={rows}
              keyExtractor={(row) => row.key}
              renderItem={({ item }) =>
                item.kind === "system" ? (
                  <SystemRow message={item.message} />
                ) : item.kind === "blocked" ? (
                  <BlockedMessage
                    message={item.message}
                    origin={server.origin}
                    token={token}
                    blocked={blocks.blocked}
                    flashed={item.message.id === flashId}
                    onShow={blocks.show}
                  />
                ) : item.kind === "message" ? (
                  <MessageRow
                    message={item.message}
                    continued={item.continued}
                    myUserId={myUserId}
                    origin={server.origin}
                    token={token}
                    onLongPress={actions.openMenu}
                    onReact={gonePartner ? undefined : actions.reactTo}
                    target={actions.targetOf(item.message) ?? (item.message.id === flashId ? "focus" : undefined)}
                    alsoSentTo={item.message.inChannel ? headerPlace(header) : undefined}
                    opened={item.opened}
                    withDay
                  />
                ) : item.kind === "day" || item.kind === "new" ? (
                  <Divider
                    label={item === countedNew ? countAndNewLabel(replyCount) : item.label}
                    fresh={item.kind === "new"}
                  />
                ) : null
              }
              onEndReached={() => engine.olderReplies(rootId)}
              onEndReachedThreshold={0.5}
              // The newest edge: the page below it, for the screen on top
              // only, and not while the landing is owed, when the list
              // reports that edge reached before it has scrolled.
              onStartReached={focused && !landOn ? newerAsk.reached : undefined}
              onStartReachedThreshold={NEAR}
              onScroll={(event) => {
                const { contentOffset, layoutMeasurement } = event.nativeEvent;
                setAwayIn(contentOffset.y > AT_LATEST ? mount : null);
                if (contentOffset.y <= AT_LATEST) atLatest();
                newerAsk.scrolled(contentOffset.y, layoutMeasurement.height);
                landing.onScrolled();
              }}
              scrollEventThrottle={16}
              onContentSizeChange={edgeHold.resized}
              onScrollBeginDrag={edgeHold.dragStarted}
              onScrollEndDrag={edgeHold.dragEnded}
              onScrollToIndexFailed={retryScroll}
              // As the channel's: scrolling leaves the keyboard in place.
              keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "none"}
              // Drawn upside down, so the top padding is the bottom edge, and
              // the bottom padding the top, under the floating header.
              contentContainerStyle={{ paddingTop: EDGE + clearance, paddingBottom: EDGE + headerHeight }}
              maintainVisibleContentPosition={{
                minIndexForVisible: 0,
                autoscrollToTopThreshold: following && !hasNewer && !landing.unseen ? FOLLOWS_WITHIN : undefined,
              }}
              ListHeaderComponent={
                thread?.loadingNewer ? (
                  <ActivityIndicator style={styles.edge} color={theme.textMuted} />
                ) : hasNewer && thread && thread.newerFailedAt !== null ? (
                  <PageRetry onPress={() => engine.retryNewerReplies(rootId)} />
                ) : undefined
              }
              ListFooterComponent={
                thread?.loadingOlder ? (
                  <ActivityIndicator style={styles.edge} color={theme.textMuted} />
                ) : atTop ? (
                  <ThreadHead
                    root={root}
                    myUserId={myUserId}
                    origin={server.origin}
                    token={token}
                    onLongPress={actions.openMenu}
                    onReact={gonePartner ? undefined : actions.reactTo}
                    target={actions.targetOf(root)}
                    view={blockView(root, blocks.blocked, blocks.opened)}
                    blocked={blocks.blocked}
                    onShow={blocks.show}
                    counted={!countedNew}
                  />
                ) : thread && thread.olderFailedAt !== null ? (
                  <PageRetry onPress={() => engine.retryOlderReplies(rootId)} />
                ) : undefined
              }
            />
          </MessageContexts>
        )}
        corner={
          // As the channel's: a scroll while the range reaches the newest
          // reply, the newest page in its place while it doesn't.
          <JumpToLatest
            shown={away || hasNewer}
            count={unseen}
            onPress={() => {
              dropLoad();
              if (hasNewer) {
                void engine.latestReplies(rootId);
                return;
              }
              setSeen({ ...seenRange, to: newestHeld });
              list.current?.scrollToOffset({ offset: 0, animated: true });
            }}
          />
        }
        composer={
          header && gonePartner ? (
            <AccountClosed name={headerPlace(header)} deleted={gonePartner.deleted} />
          ) : closed ? (
            <Text style={styles.closed}>{closed}</Text>
          ) : (
            <Composer
              ref={actions.composer}
              key={rootId}
              place={headerPlace(header)}
              mentionNames={mentionNames}
              origin={server.origin}
              token={token}
              inThread
              draftAddress={{ serverId: server.id, accountId: myUserId, channelId, threadRootId: rootId }}
              spaceId={spaceId}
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
          )
        }
      />
      <MessageContexts links={links} previews={previews}>
        {/* Never a system message's: none is in a thread (threadRows). */}
        {menuMessage && !menuMessage.event && (
          <MessageMenu
            message={menuMessage}
            myUserId={myUserId}
            canModerate={!!space && canDeleteAnyMessage(space)}
            origin={server.origin}
            token={token}
            link={threadMessageLink(server.origin, spaceId, menuMessage)}
            onReact={gonePartner ? undefined : (emoji) => actions.reactTo(menuMessage, emoji)}
            onCopyTextFailed={actions.textNotCopied}
            onCopyFailed={actions.linkNotCopied}
            onQuote={replying ? () => actions.quote(menuMessage) : undefined}
            onEdit={replying ? () => actions.startEdit(menuMessage) : undefined}
            onDelete={() => actions.deleteMessage(menuMessage)}
            onDeleteThread={mayDeleteThread({ message: menuMessage, rootId, space }) ? deleteThread : undefined}
            onHide={isByBlocked(menuMessage, blocks.blocked) ? () => blocks.hide(menuMessage.id) : undefined}
            report={
              space && canReportMessage(menuMessage, { id: myUserId }, channel)
                ? {
                    serverId: server.id,
                    spaceName: space.name,
                    onSent: actions.reportSent,
                    onLateFailure: actions.reportFailedLate,
                  }
                : undefined
            }
            onClose={actions.closeMenu}
          />
        )}
      </MessageContexts>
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
    </Screen>
  );
}

// The screen's surface under its header. `clear` is what the call pill
// adds to the header's clearance, for what clears only that by itself.
function Screen({ title, clear, children }: { title: ReactNode; clear?: number; children: ReactNode }) {
  const styles = makeStyles(useTheme());
  return (
    <View style={[styles.screen, { paddingTop: clear }]}>
      {title}
      {children}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.surface,
    },
    center: {
      marginTop: 24,
    },
    unseen: { opacity: 0 },
    edge: {
      marginVertical: 16,
    },
    closed: {
      marginHorizontal: 16,
      paddingVertical: 8,
      color: theme.textMuted,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
  });
}
