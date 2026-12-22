import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import type { QueryClient } from "@tanstack/react-query";
import { activityPath } from "../core/activity";
import { addressesMe } from "../core/alerts";
import { isPollRow } from "../core/polls";
import { isAnswerOnly, isEventCard } from "../core/scheduledEvents";
import {
  channelReadPatch,
  markerOnArrival,
  withArrival,
} from "../core/unreads";
import { ActivityKind } from "../gen/stoop/chat/v1/activity_pb";
import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import type { Message, MessageAuthor } from "../gen/stoop/chat/v1/message_pb";
import type { MessageReport } from "../gen/stoop/chat/v1/report_pb";
import type { Space } from "../gen/stoop/chat/v1/space_pb";
import type { GetInstanceStatusResponse } from "../gen/stoop/instance/v1/instance_pb";
import {
  type ClientEvent,
  ClientEventSchema,
  type ServerEvent,
  ServerEventSchema,
} from "../gen/stoop/realtime/v1/realtime_pb";
import { typingKey, useConnectionStore } from "../stores/connection";
import { useVoiceStore } from "../stores/voice";
import { startActiveReport } from "./activeReport";
import {
  refetchActivity,
  refetchActivityAfterRead,
  setActivityFlags,
} from "./activity";
import {
  noteAlert,
  refetchAlerts,
  refetchAlertsIfAny,
  refetchEveryAlertIfAny,
} from "./alerts";
import {
  applyEvent as applyToLog,
  forget,
  readRow,
  reconnected,
} from "./channelLog";
import { allChannelsKey, channelPeopleKey } from "./channelPeople";
import { byPosition, withPositions } from "./channels";
import { authClient } from "./clients";
import {
  refetchConversationCounts,
  refetchConversationCountsNow,
} from "./conversationCounts";
import { CUSTOM_EMOJI_KEY } from "./customEmoji";
import { refetchDirectMessages, refetchIfPreviewShows } from "./dms";
import { isSignedOut } from "./errors";
import { groupsKey } from "./groups";
import { INSTANCE_STATUS_KEY } from "./instanceStatus";
import { readAsItLands } from "./landsRead";
import { isMuted } from "./mutes";
import { hasAttention, maybeDesktopNotify } from "./notifications";
import { socketUrl } from "./origin";
import { invalidatePins } from "./pins";
import { myDnd, patchMyDnd } from "./presence";
import { BOT_ACCESS_KEY, linkedMessageKey } from "./queries";
import { invalidateEvents } from "./scheduledEvents";
import { confirmed, shownRead } from "./shownRead";
import { refetch, refetchMatching, refetchOlderThan } from "./stale";
import {
  applyThreadChanged,
  applyThreadMuted,
  applyThreadRead,
  askAtYou,
  noteMentionInThread,
  openThreadRootId,
  recheckAfterChannelRead,
  recheckAfterReconnect,
  recheckAtYou,
} from "./threads";
import { startTimeZoneReport } from "./timeZoneReport";
import {
  noteReadOnArrival,
  patchChannel,
  recomputeSpaceUnread,
  setSpaceUnread,
} from "./unreads";
import { leaveVoice, reportVoiceState } from "./voice";
import { isPageOutdated } from "./webBuild";

// The realtime client: one WebSocket carrying binary ServerEvent frames.
// An event about a message goes to its channel's log (api/channelLog.ts),
// which merges it by seq and asks ListChanges for anything a gap or a
// reconnect owes; every other event is applied directly to the TanStack
// Query cache, and on reconnect those queries are refetched.

const MAX_BACKOFF_MS = 15_000;

// The live socket, for client → server events (typing). Null while
// disconnected; sends are best-effort. Says whether the event went out.
let liveSocket: WebSocket | null = null;

export function sendClientEvent(
  init: Parameters<typeof create<typeof ClientEventSchema>>[1],
): boolean {
  if (liveSocket?.readyState !== WebSocket.OPEN) return false;
  const ev: ClientEvent = create(ClientEventSchema, init);
  liveSocket.send(toBinary(ClientEventSchema, ev));
  return true;
}

// The gateway's close code when the session this socket was opened with
// was revoked: signed out elsewhere, password changed, or deactivated —
// or replaced, when this browser confirmed it's the person in another tab
// and holds a new session (stillSignedIn).
const CLOSE_CREDENTIAL_REVOKED = 4001;

// The gateway's close code when this server now holds the account at its
// email step (realtime.StatusEmailRequired).
const CLOSE_EMAIL_REQUIRED = 4002;

// After that close: is this browser still signed in, on a newer session?
// Asked of the server directly rather than through the me query, and a
// few times a moment apart, because the replacement is announced before
// the tab that confirmed has stored its new cookie: an early "signed out"
// must not reach the shell, which would go to the login page. undefined
// is no answer at all (the server unreachable), which is not a sign-out.
async function stillSignedIn(): Promise<boolean | undefined> {
  for (const wait of [300, 1000, 2000]) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    try {
      await authClient.getMe({});
      return true;
    } catch (err) {
      if (!isSignedOut(err)) return undefined;
    }
  }
  return false;
}

// How long a socket may go without a frame before it is taken for dead,
// and how often that is checked. The gateway sends a Ping event every
// 10 s, which page code can see where it cannot see the control ping, so
// a live socket is never this quiet. A computer that slept can leave a
// socket the server closed long ago that the browser still calls open,
// and never fires close; Date.now() counts the time asleep, so the first
// check after waking finds it. A dial that never opens is given up after
// the same silence.
const SILENCE_LIMIT_MS = 25_000;
const SILENCE_CHECK_MS = 5_000;

// What a socket given up for dead counts as: the code a browser reports
// for a connection that ended without a close frame.
const ABNORMAL_CLOSURE = 1006;

export function startRealtime(queryClient: QueryClient): () => void {
  let ws: WebSocket | null = null;
  // Whether ws opened, and when anything last arrived on it (its dial
  // counts).
  let wsOpened = false;
  let lastHeard = 0;
  let stopped = false;
  let attempts = 0;
  // Dials in a row that failed before opening.
  let failedDials = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  const active = startActiveReport(() =>
    sendClientEvent({ payload: { case: "active", value: {} } }),
  );

  const zoneReport = startTimeZoneReport(queryClient);

  const connect = () => {
    if (stopped) return;
    const socket = new WebSocket(socketUrl("/ws"));
    ws = socket;
    wsOpened = false;
    lastHeard = Date.now();
    socket.binaryType = "arraybuffer";

    socket.onopen = () => {
      wsOpened = true;
      lastHeard = Date.now();
      failedDials = 0;
      liveSocket = socket;
      const wasReconnect = attempts > 0;
      attempts = 0;
      useConnectionStore.getState().setStatus("connected");
      // What was missed while disconnected is refetched when Ready lands;
      // the gateway forgot where we are in voice, so remind it. A fresh
      // socket while still in a call needs the same: the call outlives
      // the shell (a trip to /confirm unmounts it and closes the socket),
      // and the server dropped our voice state with the old socket.
      const inCall =
        useVoiceStore.getState().connection?.status === "connected";
      if (wasReconnect || inCall) reportVoiceState();
      active.opened();
      zoneReport.opened();
    };

    socket.onmessage = (e: MessageEvent<ArrayBuffer>) => {
      lastHeard = Date.now();
      const event = fromBinary(ServerEventSchema, new Uint8Array(e.data));
      applyEvent(queryClient, event);
    };

    socket.onclose = (e: CloseEvent) => ended(e.code);
  };

  // The current socket is done: closed, or given up for dead. Only ever
  // the current one, since a socket given up loses its handlers first.
  const ended = (code: number, delay?: number) => {
    const opened = wsOpened;
    ws = null;
    liveSocket = null;
    useConnectionStore.getState().setOnline([]);
    if (code === CLOSE_CREDENTIAL_REVOKED) {
      useConnectionStore.getState().setStatus("reconnecting");
      void stillSignedIn().then((signedIn) => {
        if (stopped) return;
        if (signedIn === false) {
          // Gone for good: the me query fails, and the shell goes to
          // the login page.
          stopped = true;
          useConnectionStore.getState().setStatus("disconnected");
          void queryClient.invalidateQueries({ queryKey: ["me"] });
          return;
        }
        // On the new session: reconnect now. Server unreachable: the
        // usual backoff; a real sign-out reaches the shell through its
        // own me query, which stops this. Either way it counts as a
        // reconnect, so voice state is reported again.
        retry(signedIn ? 0 : undefined);
      });
      return;
    }
    if (stopped) return;
    // Held at the email step: ask who we are again, and GetMe's
    // emailRequired brings the step up, which stops this. A held
    // handshake is refused before it opens (403), which a browser
    // reports as an ordinary failure, so the first dial of a streak
    // that never opened asks too: a tab whose socket was down when the
    // rule came on would otherwise redial with no step. Later dials of
    // the streak don't, and neither does a drop of an open socket.
    const firstFailedDial = !opened && failedDials++ === 0;
    if (code === CLOSE_EMAIL_REQUIRED || firstFailedDial) {
      void queryClient.invalidateQueries(
        { queryKey: ["me"] },
        // Restarted, not joined: a GetMe already on its way may predate
        // the hold, and nothing else may ask again on an idle tab.
        { cancelRefetch: true },
      );
    }
    retry(delay);
  };

  // Gives up a socket that has been silent too long. Its handlers go
  // first: its close event may come much later or never, and must not
  // touch the socket that replaces it. One that was open is redialled at
  // once; a dial that never opened waits out the backoff like any failed
  // dial, so an unreachable server is not hammered.
  const checkSilence = () => {
    const socket = ws;
    if (stopped || !socket) return;
    if (Date.now() - lastHeard < SILENCE_LIMIT_MS) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.close();
    ended(ABNORMAL_CLOSURE, wsOpened ? 0 : undefined);
  };

  // Reconnects after the backoff (or after delay), and marks the next open
  // as a reconnect.
  const retry = (delay?: number) => {
    useConnectionStore.getState().setStatus("reconnecting");
    const backoff = delay ?? Math.min(1000 * 2 ** attempts, MAX_BACKOFF_MS);
    attempts += 1;
    reconnectTimer = setTimeout(connect, backoff);
  };

  useConnectionStore.getState().setStatus("connecting");
  connect();
  const sweep = setInterval(
    () => useConnectionStore.getState().expireTyping(),
    1000,
  );
  const silence = setInterval(checkSilence, SILENCE_CHECK_MS);

  return () => {
    stopped = true;
    clearTimeout(reconnectTimer);
    clearInterval(sweep);
    clearInterval(silence);
    active.stop();
    zoneReport.stop();
    ws?.close();
    liveSocket = null;
    useConnectionStore.getState().setStatus("disconnected");
  };
}

function applyEvent(queryClient: QueryClient, event: ServerEvent) {
  const payload = event.payload;
  switch (payload.case) {
    case "ready":
      // Sent once this socket is subscribed: anything fetched before now
      // may have missed an event, so each query goes again, and each
      // channel log held asks for the changes since the seq it holds,
      // then about every thread line that shows unread.
      reconnected();
      recheckAfterReconnect();
      refetchOlderThan(queryClient, Date.now());
      useConnectionStore.getState().setUserId(payload.value.userId);
      useConnectionStore
        .getState()
        .setOnline(payload.value.presences.map((presence) => presence.userId));
      useConnectionStore.getState().setPresences(payload.value.presences);
      useVoiceStore.getState().setParticipants(payload.value.voiceParticipants);
      if (isPageOutdated(payload.value.webBuild)) {
        useConnectionStore.getState().setPageOutdated();
      }
      break;
    case "voiceStateChanged":
      if (payload.value.participant) {
        useVoiceStore
          .getState()
          .applyChange(payload.value.participant, payload.value.joined);
      }
      break;
    case "presenceChanged":
      useConnectionStore
        .getState()
        .setPresence(
          payload.value.userId,
          payload.value.online,
          payload.value.dnd,
          payload.value.mobile,
        );
      break;
    case "doNotDisturbChanged":
      // Set on this device or another: every device holds alerts alike.
      patchMyDnd(queryClient, payload.value.dnd, payload.value.until);
      break;
    case "userTyping":
      if (payload.value.userId !== useConnectionStore.getState().userId) {
        useConnectionStore
          .getState()
          .setTyping(
            typingKey(payload.value.channelId, payload.value.threadRootId),
            payload.value.userId,
          );
      }
      break;
    case "messageCreated": {
      const m = payload.value;
      applyToLog(event);
      // A new event joins its space's list.
      if (isEventCard(m)) invalidateEvents(queryClient, m.spaceId);
      // A quiet row (a system message) is in the timeline and nothing
      // more: it marks nothing read or unread and alerts no one.
      if (m.quiet) break;
      noteMentionInThread(queryClient, m);
      const { userId } = useConnectionStore.getState();
      // A reply that stays in its thread is not in the channel's timeline
      // and does not make the channel unread. Addressed to us, it is an
      // alert against the thread's marker, unless the thread is the one
      // open and being looked at. Our own reply from the app moved that
      // marker, and its ThreadRead came first.
      if (m.threadRootId && !m.inChannel) {
        // Read only while the panel follows its newest reply (readAsItLands):
        // scrolled up, or short of the newest, the reply is not brought
        // into view.
        const readingThread = readAsItLands(m);
        // Confirmed by its read, or set right from the server
        // (api/shownRead.ts); a conversation's count holds until then.
        if (readingThread) {
          shownRead(
            queryClient,
            {
              spaceId: m.spaceId,
              channelId: m.channelId,
              rootId: m.threadRootId,
            },
            m.id,
          );
        }
        if (
          addressesMe(m, userId) &&
          !readingThread &&
          !fromBlocked(queryClient, m)
        ) {
          noteAlert(queryClient, m.spaceId, m.channelId, m.threadRootId);
        }
        break;
      }
      // Read only while the timeline follows its newest row (readAsItLands):
      // scrolled up, or short of the newest, the row is counted on the
      // pill, not brought into view.
      const reading = readAsItLands(m);
      // The channel's newest message moved. Read already when our marker
      // is at it: the server moved it for our own post from the app, and
      // its ChannelRead came first and did the rest. Else read if we're
      // looking right at it, and otherwise a space channel goes bold; a
      // conversation's count is its items, which their
      // ActivityItemCreated asks for.
      let alreadyRead = false;
      patchChannel(queryClient, m.spaceId, m.channelId, (c) => {
        alreadyRead = m.id <= c.lastReadMessageId;
        return m.spaceId
          ? withArrival(c, m, reading)
          : markerOnArrival(c, m, reading);
      });
      // A conversation's preview line. Not while it is read as it lands:
      // the list could answer from before the read and show it unread
      // again, so the ChannelRead that follows asks instead. A post whose
      // ChannelRead came first is already read on the server.
      if (m.spaceId === "" && (alreadyRead || !reading)) {
        refetchDirectMessages(queryClient);
      }
      // The ChannelRead before it refetched what the read changes.
      if (alreadyRead) break;
      if (reading) {
        // Seen as it landed; the hook for the channel on screen tells the
        // server (useMarkChannelRead), and the ChannelRead that answers is
        // what reads the activity and the alert the message may be.
        noteReadOnArrival(m.channelId, m.id);
        // Confirmed by that read, or set right from the server
        // (api/shownRead.ts); a conversation's count holds until then.
        shownRead(
          queryClient,
          { spaceId: m.spaceId, channelId: m.channelId },
          m.id,
        );
      } else {
        const muted = isMuted(queryClient, m.spaceId, m.channelId);
        if (muted === undefined) {
          // The channel list isn't loaded, so we can't tell whether the
          // channel is muted; the server's has_unread knows.
          queryClient.invalidateQueries({ queryKey: ["spaces"] });
        } else if (!muted) {
          setSpaceUnread(queryClient, m.spaceId, true);
        }
        if (addressesMe(m, userId) && !fromBlocked(queryClient, m)) {
          // A reply also sent to the channel is still under its thread's
          // mute, which the server applies whatever in_channel says.
          noteAlert(queryClient, m.spaceId, m.channelId, m.threadRootId);
        }
      }
      break;
    }
    case "channelMuted": {
      const c = payload.value;
      patchChannel(queryClient, c.spaceId, c.channelId, { muted: c.muted });
      recomputeSpaceUnread(queryClient, c.spaceId);
      // A muted conversation counts nothing; unmuted, its items again.
      if (c.spaceId === "") refetchConversationCounts(queryClient);
      // A muted place leaves Activity; an unmuted one comes back.
      refetchActivity(queryClient);
      // The alert counts apply the mute: a mute can only lower them, an
      // unmute brings back what it silenced.
      if (c.muted) refetchAlertsIfAny(queryClient, c.spaceId, c.channelId);
      else refetchAlerts(queryClient, c.spaceId);
      break;
    }
    case "spaceMuted": {
      // Muted on another device: follow it here.
      const s = payload.value;
      queryClient.setQueryData<Space[]>(["spaces"], (old) =>
        old?.map((x) => (x.id === s.spaceId ? { ...x, muted: s.muted } : x)),
      );
      // A muted place leaves Activity; an unmuted one comes back.
      refetchActivity(queryClient);
      if (s.muted) refetchAlertsIfAny(queryClient, s.spaceId);
      else refetchAlerts(queryClient, s.spaceId);
      break;
    }
    case "channelRead": {
      // Read on another device (or this one); clear it everywhere, or
      // ask again when the marker stopped short of the newest message.
      const read = payload.value;
      if (read.spaceId === "") {
        // A conversation: the marker here, and its count, which is its
        // unread items, from the server, with the preview a message read
        // as it landed left behind. After the patch: writing to the list
        // clears the mark that asks an unmounted list to refetch.
        patchChannel(queryClient, "", read.channelId, {
          lastReadMessageId: read.lastReadMessageId,
        });
        confirmed(
          { spaceId: "", channelId: read.channelId },
          read.lastReadMessageId,
        );
        refetchConversationCountsNow(queryClient);
      } else {
        // Only forward, as markChannelRead: a burst shown read as it
        // landed is ahead of an earlier read's ChannelRead, and its own
        // read is on the way. Taking the earlier marker back would make
        // the channel bold for the moment between the two. If that read
        // never comes, the ledger sets the channel right from the server
        // (api/shownRead.ts).
        confirmed(
          { spaceId: read.spaceId, channelId: read.channelId },
          read.lastReadMessageId,
        );
        let behind = false;
        patchChannel(queryClient, read.spaceId, read.channelId, (c) => {
          const marker =
            c.lastReadMessageId > read.lastReadMessageId
              ? c.lastReadMessageId
              : read.lastReadMessageId;
          behind = c.lastMessageId > marker;
          return channelReadPatch(c, marker);
        });
        if (behind) {
          queryClient.invalidateQueries({
            queryKey: ["channels", read.spaceId],
            exact: true,
          });
        }
      }
      // The marker reads items about replies it passed, so a line may be
      // at the reader no longer.
      recheckAfterChannelRead(read.channelId, read.spaceId);
      recomputeSpaceUnread(queryClient, payload.value.spaceId);
      refetchActivityAfterRead(queryClient, payload.value.channelId);
      // The alerts the marker passed are gone, but not one in a thread
      // the channel doesn't show, so the count is asked for, never zeroed.
      refetchAlertsIfAny(
        queryClient,
        payload.value.spaceId,
        payload.value.channelId,
      );
      break;
    }
    case "messageUpdated": {
      // The card as held before this update, read before the log takes it.
      const before =
        readRow(payload.value.channelId, payload.value.id) ??
        queryClient.getQueryData<Message[]>(
          linkedMessageKey(payload.value.channelId, payload.value.id),
        )?.[0];
      // A root deleted while its thread has replies arrives as an update.
      applyToLog(event);
      // A vote changes nothing a copy shows (a poll's copy is its
      // question), and every vote is an update: no refetch for a poll.
      // Nor for an answer on an event's card: an edit or a cancel raises
      // its revision and is refetched like any change.
      if (!isPollRow(payload.value) && !isAnswerOnly(before, payload.value)) {
        refetchCopy(queryClient, payload.value.channelId, payload.value.id);
        refetchReportsShowing(queryClient, payload.value.id);
        if (payload.value.spaceId === "") {
          refetchIfPreviewShows(
            queryClient,
            payload.value.channelId,
            payload.value.id,
          );
        }
      }
      // An answer, an edit or a cancel changes the space's list of
      // events, and a deleted card leaves it.
      if (isEventCard(payload.value) || payload.value.deleted) {
        invalidateEvents(queryClient, payload.value.spaceId);
      }
      if (payload.value.deleted) {
        refetchActivity(queryClient);
        // A root deleted with replies stays as a placeholder; its items
        // went with it, and a conversation's count is its items.
        if (payload.value.spaceId === "") {
          refetchConversationCounts(queryClient);
        }
        refetchAlertsIfAny(
          queryClient,
          payload.value.spaceId,
          payload.value.channelId,
        );
      }
      break;
    }
    case "threadChanged": {
      // The root's summary line: count, last reply, faces, and our count.
      applyThreadChanged(queryClient, event, payload.value);
      break;
    }
    case "threadMuted": {
      const t = payload.value;
      applyThreadMuted(queryClient, t.channelId, t.rootMessageId, t.muted);
      // A muted thread's items count for nothing in its conversation.
      if (t.spaceId === "") refetchConversationCounts(queryClient);
      if (t.muted) refetchAlertsIfAny(queryClient, t.spaceId, t.channelId);
      else refetchAlerts(queryClient, t.spaceId);
      break;
    }
    case "activityRead": {
      // Read here or on another device: the dots now, the cards after,
      // and the alert counts, which are of unread items too.
      setActivityFlags(queryClient, payload.value);
      recheckAtYou();
      refetchActivity(queryClient);
      // It may have read items in conversations, which their counts are.
      refetchConversationCounts(queryClient);
      refetchEveryAlertIfAny(queryClient);
      break;
    }
    case "threadRead": {
      const t = payload.value;
      applyThreadRead(t);
      refetchActivityAfterRead(queryClient, t.channelId);
      confirmed(
        { spaceId: t.spaceId, channelId: t.channelId, rootId: t.rootMessageId },
        t.lastReadMessageId,
      );
      // A thread in a conversation: its items are in the count.
      if (t.spaceId === "") refetchConversationCountsNow(queryClient);
      refetchAlertsIfAny(queryClient, t.spaceId, t.channelId);
      break;
    }
    case "messagePinned": {
      // The delta, not the list: the log takes the flag, the pin list is
      // dropped.
      applyToLog(event);
      invalidatePins(queryClient, payload.value.channelId);
      refetchCopy(
        queryClient,
        payload.value.channelId,
        payload.value.messageId,
      );
      break;
    }
    case "reactionsChanged": {
      // The message's full reaction list; no unread effect, no activity
      // item.
      applyToLog(event);
      refetchCopy(
        queryClient,
        payload.value.channelId,
        payload.value.messageId,
      );
      break;
    }
    case "messageDeleted": {
      const d = payload.value;
      // A tombstone in the log; a root's takes its thread's rows with it
      // through the catch-up the seq gap asks for.
      applyToLog(event);
      refetchCopy(queryClient, d.channelId, d.messageId);
      // The channel's newest message may have changed; refetch the list.
      // A conversation's count, its items, may have lost some too.
      if (d.spaceId) {
        queryClient.invalidateQueries({ queryKey: ["channels", d.spaceId] });
      } else {
        refetchConversationCounts(queryClient);
      }
      refetchActivity(queryClient);
      // The tombstone does not say what the row was: an event's card
      // takes its event off the space's list.
      invalidateEvents(queryClient, d.spaceId);
      // An alert deleted with it lowers the space's count too.
      refetchAlertsIfAny(queryClient, d.spaceId, d.channelId);
      break;
    }
    case "channelUpdated": {
      const c = payload.value;
      // What a bot may do, on a profile open on it, can change with this.
      queryClient.invalidateQueries({ queryKey: BOT_ACCESS_KEY });
      queryClient.invalidateQueries({ queryKey: ["all-channels"] });
      queryClient.setQueryData<Channel[]>(["channels", c.spaceId], (old) =>
        old
          ? byPosition(
              old.map((x) =>
                x.id === c.id
                  ? {
                      ...x,
                      name: c.name,
                      position: c.position,
                      topic: c.topic,
                      postPolicy: c.postPolicy,
                    }
                  : x,
              ),
            )
          : old,
      );
      break;
    }
    case "channelDeleted":
      forget(payload.value.channelId);
      // What a bot may do, on a profile open on it, can change with this.
      queryClient.invalidateQueries({ queryKey: BOT_ACCESS_KEY });
      // Deleted, or a private channel the reader left: its events go.
      invalidateEvents(queryClient, payload.value.spaceId);
      queryClient.invalidateQueries({ queryKey: ["all-channels"] });
      queryClient.setQueryData<Channel[]>(
        ["channels", payload.value.spaceId],
        (old) => old?.filter((x) => x.id !== payload.value.channelId),
      );
      // The one-message copies fetched for it (linkedMessageKey) go too.
      queryClient.removeQueries({
        queryKey: ["messages", payload.value.channelId],
      });
      // Its alerts went with it, and so did its share of the space's dot
      // and count.
      refetchActivity(queryClient);
      recomputeSpaceUnread(queryClient, payload.value.spaceId);
      refetchAlertsIfAny(queryClient, payload.value.spaceId);
      useVoiceStore.getState().dropChannel(payload.value.channelId);
      if (
        useVoiceStore.getState().connection?.channelId ===
        payload.value.channelId
      ) {
        leaveVoice();
      }
      break;
    case "channelsReordered":
      queryClient.invalidateQueries({ queryKey: ["all-channels"] });
      queryClient.setQueryData<Channel[]>(
        ["channels", payload.value.spaceId],
        (old) => (old ? withPositions(old, payload.value.channels) : old),
      );
      break;
    case "channelCreated":
      queryClient.invalidateQueries({ queryKey: ["all-channels"] });
      // A private channel the reader joined brings its events with it.
      invalidateEvents(queryClient, payload.value.spaceId);
      // A DM someone opened with us arrives here too (no space).
      queryClient.invalidateQueries({
        queryKey: payload.value.spaceId
          ? ["channels", payload.value.spaceId]
          : ["dms"],
      });
      break;
    case "spaceJoined":
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
      break;
    case "channelMemberJoined":
    case "channelMemberLeft":
      // What a bot may do, on a profile open on it, can change with this.
      queryClient.invalidateQueries({ queryKey: BOT_ACCESS_KEY });
      queryClient.invalidateQueries({
        queryKey: channelPeopleKey(payload.value.channelId),
      });
      queryClient.invalidateQueries({ queryKey: ["all-channels"] });
      break;
    case "activityItemCreated": {
      const item = payload.value.item;
      if (item) {
        refetchActivity(queryClient);
        // A conversation's count is its unread items; one read as it
        // lands keeps its count until the read does (api/dms.ts).
        if (item.spaceId === "" && item.channelId !== "") {
          refetchConversationCounts(queryClient);
        }
        // A mention of us or reply to us in a thread: its line may be red.
        // In a conversation any item is, and who is in its threads is the
        // server's to say, so its line is asked for whatever the item.
        if (
          item.threadRootId &&
          (item.spaceId === "" ||
            item.kind === ActivityKind.MENTION ||
            item.kind === ActivityKind.REPLY)
        ) {
          askAtYou(item.channelId, item.threadRootId);
        }
        // No banner while reading that DM or thread, while we're on Do not
        // disturb, or from somewhere we muted — the server stamped that on
        // the item, so it holds even for a space this tab has never opened.
        const { activeChannelId } = useConnectionStore.getState();
        const reading = item.channelId === activeChannelId && hasAttention();
        const readingThread =
          item.threadRootId !== "" &&
          item.threadRootId === openThreadRootId() &&
          hasAttention();
        maybeDesktopNotify(
          item,
          activityPath(item),
          myDnd(queryClient) ||
            item.muted ||
            readingThread ||
            (reading && item.kind === ActivityKind.DM),
          item.kind === ActivityKind.USER_REPORT
            ? queryClient.getQueryData<GetInstanceStatusResponse>(
                INSTANCE_STATUS_KEY,
              )?.instanceName || "Stoop"
            : queryClient
                .getQueryData<Space[]>(["spaces"])
                ?.find((space) => space.id === item.spaceId)?.name,
        );
      }
      break;
    }
    case "memberJoined":
      // What a bot may do, on a profile open on it, can change with this.
      queryClient.invalidateQueries({ queryKey: BOT_ACCESS_KEY });
      queryClient.invalidateQueries({
        queryKey: ["members", payload.value.spaceId],
      });
      // A profile page open on them holds "not a member here" for this
      // space (memberQuery); they are one now.
      queryClient.invalidateQueries({
        queryKey: ["member", payload.value.spaceId, payload.value.userId],
      });
      break;
    case "memberRoleChanged":
      // What a bot may do, on a profile open on it, can change with this.
      queryClient.invalidateQueries({ queryKey: BOT_ACCESS_KEY });
      queryClient.invalidateQueries({
        queryKey: ["member", payload.value.spaceId, payload.value.userId],
      });
      queryClient.invalidateQueries({
        queryKey: ["members", payload.value.spaceId],
      });
      // If it was us, our my_role changed too, and with it which invites
      // we may see: all of them with invites.manage, else only our own.
      if (payload.value.userId === useConnectionStore.getState().userId) {
        queryClient.invalidateQueries({ queryKey: ["spaces"] });
        queryClient.removeQueries({
          queryKey: ["invites", payload.value.spaceId],
        });
        // And whether we moderate it, which the Reports lists need.
        queryClient.removeQueries({
          queryKey: ["reports", payload.value.spaceId],
        });
        // A role can open or close private channels.
        refetchActivity(queryClient);
        // Whether we may add custom emoji can go with a space's role.
        queryClient.invalidateQueries({ queryKey: CUSTOM_EMOJI_KEY });
      }
      break;
    case "memberUpdated":
      // A new avatar or name, or an admin deactivating or reactivating
      // the account: refetch them wherever they're shown. Message rows
      // read their author, and a mention its handle, from the members
      // list, or for someone not on it (deactivated, left, deleted) from
      // their profile (core/author.ts, api/authors.ts), so the messages
      // themselves are not fetched again. An avatar is set by a job after
      // the upload returns, so our own and a bot's go too.
      if (payload.value.spaceId) {
        queryClient.invalidateQueries({
          queryKey: ["member", payload.value.spaceId, payload.value.userId],
        });
        queryClient.invalidateQueries({
          queryKey: ["members", payload.value.spaceId],
        });
        // A deactivated account leaves the space's lists and counts of
        // people, and a reactivated one comes back, with no event of
        // their own: private channels' people, groups, and the counts
        // Space settings and Server admin show.
        queryClient.invalidateQueries({ queryKey: ["channel-people"] });
        queryClient.invalidateQueries({
          queryKey: groupsKey(payload.value.spaceId),
        });
        queryClient.invalidateQueries({
          queryKey: allChannelsKey(payload.value.spaceId),
        });
        queryClient.invalidateQueries({
          queryKey: ["spaces", "admin"],
          exact: true,
        });
      }
      // Without a space it reached us as their conversation partner (or
      // on our own devices), and only what is not a space's changes here.
      queryClient.invalidateQueries({
        queryKey: ["user-profile", payload.value.userId],
      });
      queryClient.invalidateQueries({ queryKey: ["bots"] });
      // A conversation's rows read their author from its participants, as
      // its header and its row in the list do; a one-to-one with a
      // deactivated account turns read-only (ChannelView).
      queryClient.invalidateQueries({ queryKey: ["dms"] });
      if (payload.value.userId === useConnectionStore.getState().userId) {
        queryClient.invalidateQueries({ queryKey: ["me"] });
      }
      break;
    case "memberRemoved":
      // What a bot may do, on a profile open on it, can change with this.
      queryClient.invalidateQueries({ queryKey: BOT_ACCESS_KEY });
      queryClient.invalidateQueries({
        queryKey: ["members", payload.value.spaceId],
      });
      // Asked again, not dropped: a profile page open on them still
      // lists this space until the answer says they are not in it.
      queryClient.invalidateQueries({
        queryKey: ["member", payload.value.spaceId, payload.value.userId],
      });
      // Leaving a space takes someone out of its private channels and its
      // groups with no event of its own.
      queryClient.invalidateQueries({ queryKey: ["channel-people"] });
      queryClient.invalidateQueries({
        queryKey: groupsKey(payload.value.spaceId),
      });
      // Their messages stay, their author read from the profile once they
      // are off the members list; an account deleting itself leaves every
      // space this way, and the profile is what carries the deleted mark.
      queryClient.invalidateQueries({
        queryKey: ["user-profile", payload.value.userId],
      });
      // A conversation's participants carry the deleted mark too, and a
      // one-to-one with a deleted account turns read-only (ChannelView).
      // Someone who shares no space with them hears of it on the next load.
      queryClient.invalidateQueries({ queryKey: ["dms"] });
      // If it was us, the spaces list shrinks: SpaceLayout bounces home, and
      // a channel of it open inside Activity goes back to /activity
      // (ChannelView).
      if (payload.value.userId === useConnectionStore.getState().userId) {
        queryClient.invalidateQueries({ queryKey: ["spaces"] });
        // The space's places leave Activity.
        refetchActivity(queryClient);
        // Whether we may add custom emoji can go with a space's role.
        queryClient.invalidateQueries({ queryKey: CUSTOM_EMOJI_KEY });
        leaveVoiceIn(payload.value.spaceId);
      }
      break;
    case "groupsChanged":
      // A mention names its group by id and reads the handle from the
      // groups list, so a rename shows on old messages from this alone.
      queryClient.invalidateQueries({
        queryKey: groupsKey(payload.value.spaceId),
      });
      break;
    case "spaceUpdated": {
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
      // The space's voice switch decides which channels it lists.
      const space = payload.value.space;
      if (space) {
        queryClient.invalidateQueries({ queryKey: ["channels", space.id] });
        if (!space.voiceEnabled) leaveVoiceIn(space.id);
      }
      break;
    }
    case "reportsChanged":
      // A case opened, gained a report or closed. The count is per reader
      // (their own messages are left out), so it comes from the spaces
      // list; the Reports page's lists are asked again if on screen.
      refetchMatching(queryClient, ["spaces"]);
      refetchMatching(queryClient, ["reports", payload.value.spaceId]);
      break;
    case "userReportsChanged":
      // A case about a person opened, gained a report or closed.
      refetchMatching(queryClient, ["user-reports"]);
      break;
    case "customEmojiChanged":
      refetchMatching(queryClient, CUSTOM_EMOJI_KEY);
      break;
    case "spaceDeleted": {
      const id = payload.value.spaceId;
      queryClient.setQueryData<Space[]>(["spaces"], (old) =>
        old?.filter((s) => s.id !== id),
      );
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
      // A bot's profile listed what it may do there.
      queryClient.invalidateQueries({ queryKey: BOT_ACCESS_KEY });
      // Its activity went with it on the server.
      refetchActivity(queryClient);
      leaveVoiceIn(id);
      break;
    }
    default:
      break;
  }
}

// Whether a message is from someone the reader has blocked, as far as
// the cache knows: MessageCreated is broadcast regardless, but the
// server counts no alert from them. A cold cache says no, and the next
// refetch of the counts puts it right.
function fromBlocked(queryClient: QueryClient, message: Message): boolean {
  const blocked = queryClient.getQueryData<MessageAuthor[]>(["blocked"]);
  return !!blocked?.some((user) => user.id === message.author?.id);
}

// A Reports list holding a case about this message shows its text as it
// reads now, which an edit changes without a ReportsChanged.
function refetchReportsShowing(queryClient: QueryClient, messageId: string) {
  for (const query of queryClient
    .getQueryCache()
    .findAll({ queryKey: ["reports"] })) {
    const reports = query.state.data as MessageReport[] | undefined;
    if (reports?.some((report) => report.messageId === messageId)) {
      refetch(queryClient, query);
    }
  }
}

// Kicked from, or lost, the space we're talking in.
function leaveVoiceIn(spaceId: string) {
  if (useVoiceStore.getState().connection?.spaceId === spaceId) leaveVoice();
}

// A one-message copy fetched on its own (a linked message's card, a
// thread's root before the log held it) is outside the log: an event
// about the message asks for it again, where something still shows it.
function refetchCopy(
  queryClient: QueryClient,
  channelId: string,
  messageId: string,
) {
  queryClient.invalidateQueries({
    queryKey: linkedMessageKey(channelId, messageId),
    exact: true,
  });
}
