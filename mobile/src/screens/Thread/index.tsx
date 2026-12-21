import { blockView, isByBlocked, isHidden } from "@stoop/core/blocks";
import { headerPlace } from "@stoop/core/channelHeader";
import { isShown, threadItems } from "@stoop/core/channelLog";
import { firstUnreadReplyId, type GroupedRow, threadRows } from "@stoop/core/grouping";
import { canDeleteAnyMessage, canReportMessage } from "@stoop/core/permissions";
import { threadRepliesClosed } from "@stoop/core/threadReplies";
import { isFollowing, newestToRead } from "@stoop/core/unreads";
import { useIsFocused, useRouter } from "expo-router";
import { type ReactNode, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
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
import type { SavedServer } from "../../servers";
import { type Theme, tokens, useTheme } from "../../theme";
import AccountClosed from "../Channel/AccountClosed";
import BlockedMessage from "../Channel/BlockedMessage";
import CallPill, { useCallPill } from "../Channel/CallPill";
import { olderFits } from "../Channel/channelEngine";
import { AT_LATEST, atNewestEdge, markable } from "../Channel/markable";
import { fitsAtEdge, type Opening, openingAfter } from "../Channel/openingEdge";
import ChannelOutcome from "../Channel/ChannelOutcome";
import PageRetry from "../Channel/PageRetry";
import Composer from "../Channel/Composer";
import ComposerDock from "../Channel/ComposerDock";
import Divider from "../Channel/Divider";
import MessageMenu from "../Channel/MessageMenu";
import MessageRow from "../Channel/MessageRow";
import ScreenHeader, { useHeaderClearance, useHeaderReach } from "../Channel/ScreenHeader";
import SystemRow from "../Channel/SystemRow";
import { readOnlyPartner } from "../Channel/readOnlyPartner";
import { threadMute } from "../Channel/headerActions";
import { useChannelLinks } from "../Channel/useChannelLinks";
import Unavailable from "../Channel/Unavailable";
import { useChannelLog } from "../Channel/useChannelLog";
import { useFlash } from "../Channel/useFlash";
import { useFollowSend } from "../Channel/useFollowSend";
import { useMentionNames } from "../Channel/useMentionNames";
import { useMessageActions } from "../Channel/useMessageActions";
import { useRowPlacement } from "../Channel/useRowPlacement";
import { useScrollRetry } from "../Channel/useScrollRetry";
import { logWhileDeleting, mayDeleteThread, rootStands } from "./deleteThread";
import ThreadHead from "./ThreadHead";
import ThreadTitle from "./ThreadTitle";
import { readThreadShown } from "./threadReadDue";

// A thread, pushed over its channel: the root at the top, ruled off, how
// many replies it has, and the replies under it, newest at the bottom,
// older ones loading as the reader scrolls up, the root shown once
// nothing older is left. It shares the channel's log (useChannelLog with
// the root's id), so a reply, an edit or a deletion of a reply or of the
// root lands here as it does in the channel; a root deleted while
// replies live stays as the channel's placeholder. It opens at the "New"
// line above the replies the reader hadn't read (the root's unread
// count, as the server gave it when the thread opened) and marks the
// thread read up to the newest reply it draws while it is on screen with
// the app open, again for each newer one; opened on a reply (`focusId`: one also sent to the channel,
// or one the channel was opened at), it lands on that reply instead,
// ringed for a moment (useFlash), when it is among the replies loaded.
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

// How long after a failed read it is asked for again.
const READ_RETRY_MS = 5000;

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
  const { state, engine } = useChannelLog(server, spaceId, channelId, rootId);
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
  const follow = useFollowSend(list);
  const landed = useRef(false);
  // Whether the list is scrolled up from its newest reply, and whether
  // its opening has landed where that edge is in view (openingEdge.ts):
  // nothing is read before, nor while scrolled up.
  const [away, setAway] = useState(false);
  const [opening, tellOpening] = useReducer(openingAfter, "deciding" as Opening);
  const decideOpening = useRef(() => {});
  const composerClearance = useRef(0);
  // Back to the newest reply after the reader's own: they took the list.
  const followSend = useCallback(() => {
    tellOpening({ type: "taken" });
    follow();
  }, [follow]);
  const { flashId, flash } = useFlash();

  const held = log.rows.get(rootId);
  const root = held && isShown(held) ? held : undefined;
  const items = threadItems(log, rootId);
  const replies = useMemo(() => (root ? items.slice(1) : items), [root, items]);
  const opened = !!view && view.generation > 0;
  // Who is hidden here, and which of their rows the reader opened: in a
  // space's thread only.
  const blocks = useBlockedRows(server.id, rootId, spaceId !== "");

  // Where the "New" line goes, decided once, when the replies first show:
  // the read that follows clears the count it is worked out from.
  const [firstNew, setFirstNew] = useState<string | undefined | null>(null);
  const decided = firstNew !== null;
  if (!decided && opened && root && header && blocks.ready) {
    setFirstNew(firstUnreadReplyId(replies, root.thread?.unreadCount ?? 0, header.myUserId));
  }

  // Whether the screen is still mounted, for answers that land later,
  // and the read asked for again after a failure.
  const mounted = useRef(true);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(retryTimer.current);
    };
  }, []);
  // Read while on screen, up to the newest reply drawn and no further
  // (threadReadDue.ts), again for each newer one drawn, and again
  // whenever the count comes back above nothing, so the read wins. A read
  // that fails is asked for again after a moment, naming what is drawn
  // by then. Another thread shown in place starts afresh.
  const unread = root?.thread?.unreadCount ?? 0;
  const newestReply = useMemo(() => newestToRead(replies), [replies]);
  // What the read names, and what the thread's notifications clear to:
  // the same id (markable.ts), nothing while the list is not following
  // its newest reply.
  const markTo = markable(newestReply, decided, isFollowing(view, !away && opening === "free"));
  // A reply arriving here while it is being read rings nothing, and one
  // in the system's list goes as the read reaches it.
  useFocusedPlace({ serverId: server.id, channelId, threadRootId: rootId, drawnTo: markTo }, focused && active);
  const marked = useRef("");
  const shownRoot = useRef(rootId);
  if (shownRoot.current !== rootId) {
    shownRoot.current = rootId;
    marked.current = "";
  }
  const [retries, setRetries] = useState(0);
  useEffect(() => {
    void readThreadShown(
      { marked },
      {
        ready: decided,
        newestId: markTo,
        unread,
        onScreen: focused && active,
      },
      (replyId) => engine.readThread(rootId, replyId),
    )?.then((took) => {
      if (took || !mounted.current) return;
      clearTimeout(retryTimer.current);
      retryTimer.current = setTimeout(() => setRetries((count) => count + 1), READ_RETRY_MS);
    });
  }, [decided, markTo, unread, focused, active, engine, rootId, retries]);

  // Newest first, for a list drawn from the bottom up.
  const rows = useMemo(
    () => (decided ? threadRows(replies, firstNew ?? undefined, blocks.blocked, blocks.opened).reverse() : []),
    [decided, replies, firstNew, blocks.blocked, blocks.opened],
  );
  // A row scrolled to goes in the middle, or by its top under the header
  // when it is taller than the room (useRowPlacement). The row the
  // opening lands on is put there once it is laid out, by where the list
  // has it: the newest reply too, which no scroll would otherwise reach,
  // and whose foot alone would show when it is taller than the room.
  const landingKey = useRef<string | null>(null);
  const latestRows = useRef(rows);
  latestRows.current = rows;
  const placement = useRowPlacement(headerHeight + 12, () => {
    decideOpening.current();
    const key = landingKey.current;
    if (key === null || !placement.laidOut(key)) return;
    landingKey.current = null;
    const index = latestRows.current.findIndex((row) => row.key === key);
    if (index >= 0) list.current?.scrollToIndex({ index, animated: false, ...placement.placementOf(key) });
  });
  const retryScroll = useScrollRetry(list, rows, placement.placementOf);

  // Opening lands on the reply it was opened on, ringed for a moment, or
  // else the "New" line, once, decided by the rows as the list lays them
  // out (openingEdge.ts): when the newest through that row fit between
  // the composer and the header the list stays at its newest edge, and
  // is read; otherwise it is scrolled to the row, and nothing is read
  // until the reader is back at the edge. Asked again as each row is laid
  // out until it can tell. A scroll to a row the list has not drawn
  // fails, and its retry brings the list near enough to draw it.
  const focusIndex = focusId ? rows.findIndex((row) => "message" in row && row.message.id === focusId) : -1;
  const landIndex = focusIndex >= 0 ? focusIndex : rows.findIndex((row) => row.kind === "new");
  decideOpening.current = () => {
    if (landed.current || rows.length === 0) return;
    const room = placement.viewport() - (12 + composerClearance.current) - headerHeight;
    const fits =
      landIndex < 0
        ? true
        : fitsAtEdge(
            rows.slice(0, landIndex + 1).map((row) => placement.heightOf(row.key)),
            room,
          );
    if (fits === undefined) return;
    landed.current = true;
    tellOpening({ type: "measured", fits });
    if (!fits) {
      landingKey.current = rows[landIndex].key;
      list.current?.scrollToIndex({ index: landIndex, viewPosition: 0.5, animated: false });
    }
    if (focusId && focusIndex >= 0) flash(focusId);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: decideOpening reads the render's rows
  useEffect(() => decideOpening.current(), [rows, landIndex]);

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
  const previews = useLinkPreviewActions(status.origins, header?.space, actions.dismissPreview);
  // A mute asked for: the bell waits for the server's answer, as web's,
  // and a second tap meanwhile does nothing. Each tap turns over what
  // the log holds as it lands, not what the header was drawn with.
  const [muting, setMuting] = useState(false);
  const mutingNow = useRef(false);
  const { notify } = actions;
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
      followSend();
    },
    [send, rootId, followSend],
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
  // The root heads the list once nothing older is left to load, or none
  // fits.
  const atTop = !view?.hasOlder || !olderFits(log, rootId);
  const { menuMessage } = actions;

  return (
    <Screen title={title}>
      <ComposerDock
        notice={actions.notice}
        list={(clearance) => {
          composerClearance.current = clearance;
          return (
          <MessageContexts links={links} previews={previews} view={viewer.open} audio={audio} cells={placement.cells}>
            <FlatList
              ref={list}
              inverted
              CellRendererComponent={RowCell}
              onLayout={placement.onListLayout}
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
                  <Divider label={item.label} fresh={item.kind === "new"} />
                ) : null
              }
              onEndReached={() => engine.olderReplies(rootId)}
              onEndReachedThreshold={0.5}
              onScrollToIndexFailed={retryScroll}
              // Every frame, as the channel's: the last event, back at the
              // edge, must get here.
              onScroll={(event) => {
                const offset = event.nativeEvent.contentOffset.y;
                setAway(!atNewestEdge(offset));
                tellOpening({ type: "scrolled", offset });
              }}
              onScrollBeginDrag={() => tellOpening({ type: "taken" })}
              scrollEventThrottle={16}
              // As the channel's: scrolling leaves the keyboard in place.
              keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "none"}
              // Drawn upside down, so the top padding is the bottom edge, and
              // the bottom padding the top, under the floating header.
              contentContainerStyle={{ paddingTop: 12 + clearance, paddingBottom: 12 + headerHeight }}
              maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: AT_LATEST }}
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
                  />
                ) : thread && thread.olderFailedAt !== null ? (
                  <PageRetry onPress={() => engine.retryOlderReplies(rootId)} />
                ) : undefined
              }
            />
          </MessageContexts>
          );
        }}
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
