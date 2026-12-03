import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useChannelItems, useOpenView } from "../../api/channelLog";
import { channelNameText, isAnnouncement } from "../../api/channels";
import { useChannelRecord, useDirectMessages, usePeople } from "../../api/dms";
import { useMe, useSpaces } from "../../api/queries";
import { joinVoice } from "../../api/voice";
import { ChannelGlyph } from "../../components/ChannelGlyph";
import { ChannelName } from "../../components/ChannelName";
import { PeopleButton } from "../../components/ChannelPeople";
import { ChannelTopic } from "../../components/ChannelTopic";
import { MenuButton } from "../../components/MenuButton";
import { PinnedMessages } from "../../components/PinnedMessages";
import { SearchLauncher } from "../../components/SearchLauncher";
import { VoiceStage } from "../../components/VoiceStage";
import { dmIsGroup, dmIsNotes, dmTitle } from "../../core/dms";
import { canPost, canStartThreads } from "../../core/permissions";
import { ChannelKind } from "../../gen/stoop/chat/v1/channel_pb";
import type { Message } from "../../gen/stoop/chat/v1/message_pb";
import { useMarkChannelRead } from "../../hooks/useMarkChannelRead";
import { useConnectionStore } from "../../stores/connection";
import { useVoiceStore } from "../../stores/voice";
import { DMTitle } from "../DirectMessages/DMTitle";
import { Composer } from "./Composer";
import { MessageList } from "./MessageList";
import { PostingClosed } from "./PostingClosed";
import { useRestoredQuote } from "./useRestoredQuote";

const CHAT_HIDDEN_KEY = "stoop.voiceChatHidden";

function loadChatHidden(): boolean {
  try {
    return localStorage.getItem(CHAT_HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

function saveChatHidden(hidden: boolean): boolean {
  try {
    localStorage.setItem(CHAT_HIDDEN_KEY, hidden ? "1" : "0");
  } catch {
    // fine
  }
  return hidden;
}

export function ChannelView() {
  const params = useParams({ strict: false }) as {
    spaceId?: string;
    channelId: string;
  };
  const channelId = params.channelId;
  // "" for a direct message (/dm/$channelId): no space, no members —
  // the people come from the DM's participants (api/dms.ts).
  const spaceId = params.spaceId ?? "";
  const { channel, loaded } = useChannelRecord(spaceId, channelId);
  const { data: spaces } = useSpaces();
  const space = spaces?.find((s) => s.id === spaceId);
  const isDM = spaceId === "";
  // What to call the conversation in a sentence: "#general", a private
  // channel's bare name, or the other person.
  const { data: dms } = useDirectMessages(isDM);
  const { data: me } = useMe();
  const dm = isDM ? dms?.find((d) => d.channel?.id === channelId) : undefined;
  const title = isDM
    ? dm
      ? dmTitle(dm, me?.id)
      : ""
    : channel
      ? channelNameText(channel)
      : "";
  const label = !isDM && channel ? <ChannelName channel={channel} /> : title;
  const isNotes = !!dm && dmIsNotes(dm);
  // Named by a title, not one person's handle: a group, and the reader's
  // own notes ("Message Ada (you)", not "Message @Ada (you)").
  const isGroup = !!dm && (dmIsGroup(dm) || isNotes);
  // ?m=<messageId>: open the view around that message rather than the
  // newest page (activity, shared links).
  // A thread link opens the channel at its root, which ?t= names (the
  // server centres a bare ?m= reply's window there too); the side panel
  // opens the thread itself.
  const { m, t } = useSearch({ strict: false }) as { m?: string; t?: string };
  // Held for the channel it arrived in: the side panel takes a thread
  // link's ?t= and ?m= out of the address before the first page may have
  // landed, and the channel must still land on the root. `visit` counts
  // the links followed, so the same message linked twice lands twice.
  const [arrival, setArrival] = useState<{
    channelId: string;
    id: string;
    inAddress: boolean;
    visit: number;
  } | null>(null);
  const linked = t ?? m;
  if (
    linked &&
    (!arrival?.inAddress ||
      arrival.id !== linked ||
      arrival.channelId !== channelId)
  ) {
    setArrival({
      channelId,
      id: linked,
      inAddress: true,
      visit: (arrival?.visit ?? 0) + 1,
    });
  } else if (!linked && arrival?.inAddress) {
    setArrival({ ...arrival, inAddress: false });
  }
  const jumpTarget = arrival?.channelId === channelId ? arrival.id : undefined;
  // The channel's log, held while this page shows it: its newest page, or
  // for a link the page around the message (the list's jump brings it).
  useOpenView({ channelId }, jumpTarget);
  const messages = useChannelItems(channelId);
  // Deleted (or never existed): back to the space's first channel, or
  // the DM list.
  const navigate = useNavigate();
  useEffect(() => {
    if (!loaded || channel) return;
    if (spaceId) {
      navigate({ to: "/s/$spaceId", params: { spaceId }, replace: true });
    } else {
      navigate({ to: "/dm", replace: true });
    }
  }, [loaded, channel, navigate, spaceId]);
  // Where "new" starts: the read marker as it was when this channel was
  // opened. Snapshotted so the divider doesn't chase the marker as the
  // hook below advances it.
  const [divider, setDivider] = useState<{
    channelId: string;
    afterId: string;
  } | null>(null);
  if (channel && divider?.channelId !== channelId) {
    setDivider({ channelId, afterId: channel.lastReadMessageId });
  }
  useMarkChannelRead(spaceId, channelId);
  // In this voice channel: its stage sits above the chat from the moment
  // the join starts and stays for as long as we're in it, whatever the
  // status — connecting, connected, or failed. The stage itself says
  // which (VoiceStage).
  const onStage = useVoiceStore((s) => s.connection?.channelId === channelId);
  // Hiding the chat hands the whole pane to the video; the choice is
  // kept per browser (the toggle lives on the stage, VoiceStage) and
  // only ever applies while we're on a stage — a text channel always
  // has its timeline.
  const [chatHidden, setChatHidden] = useState(loadChatHidden);
  const stage = channel?.kind === ChannelKind.VOICE && onStage;
  const hideChat = stage && chatHidden;
  // The message being replied to, if any; cleared on send or Esc.
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: drop a pending reply or edit when switching channels
  useEffect(() => {
    setReplyTo(null);
    setEditingId(null);
  }, [channelId]);
  // A restored draft's quote becomes the reply once the log holds it.
  const restoreQuote = useRestoredQuote(channelId, undefined, setReplyTo);
  const editLast = () => {
    // The last message I wrote; a system row is never one to edit.
    const mine = messages.filter((m) => !m.event && m.author?.id === me?.id);
    const last = mine[mine.length - 1];
    if (last) setEditingId(last.id);
  };

  return (
    <main className="channel-view">
      <header className="channel-header">
        <MenuButton />
        {channel?.kind === ChannelKind.DM ? (
          <DMTitle channelId={channelId} />
        ) : (
          <>
            <ChannelGlyph channel={channel} />
            <span className="channel-title">{channel?.name ?? "…"}</span>
          </>
        )}
        {channel && <ChannelTopic channel={channel} space={space} />}
        {channel?.kind === ChannelKind.VOICE && (
          <JoinVoiceChip spaceId={spaceId} channelId={channel.id} />
        )}
        {channel?.private && <PeopleButton channel={channel} />}
        {!isDM && <PinnedMessages spaceId={spaceId} channelId={channelId} />}
        {!isDM && <SearchLauncher spaceId={spaceId} channelId={channelId} />}
      </header>
      {stage && (
        <VoiceStage
          spaceId={spaceId}
          channelId={channelId}
          chatHidden={chatHidden}
          onToggleChat={() => setChatHidden(saveChatHidden(!chatHidden))}
        />
      )}
      {!hideChat && (
        <>
          <MessageList
            key={channelId}
            spaceId={spaceId}
            channelId={channelId}
            channelName={title}
            channelLabel={label}
            dm={isDM}
            group={isGroup}
            notes={isNotes}
            newAfterId={
              divider?.channelId === channelId ? divider.afterId : null
            }
            jumpTarget={jumpTarget}
            jumpVisit={arrival?.visit}
            editingId={editingId}
            onEdit={setEditingId}
            onReply={setReplyTo}
            threadsAllowed={canStartThreads(space, channel)}
          />
          {canPost(space, channel) ? (
            <Composer
              channelId={channelId}
              channelName={title}
              channelLabel={label}
              dm={isDM}
              group={isGroup}
              notes={isNotes}
              announcement={isAnnouncement(channel)}
              spaceId={spaceId}
              replyTo={replyTo}
              onCancelReply={() => setReplyTo(null)}
              onReply={setReplyTo}
              onEditLast={editLast}
              onRestoreQuote={restoreQuote}
            />
          ) : (
            <PostingClosed channelName={label} />
          )}
          <TypingIndicator channelId={channelId} spaceId={spaceId} />
        </>
      )}
    </main>
  );
}

// "bea is typing…" under the composer, so it never covers the newest
// rows — names resolved from the members list.
function TypingIndicator({
  channelId,
  spaceId,
}: {
  channelId: string;
  spaceId: string;
}) {
  const typing = useConnectionStore((s) => s.typing[channelId]);
  const members = usePeople(spaceId, channelId);
  const names = Object.keys(typing ?? {})
    .map((id) => members?.find((m) => m.userId === id))
    .filter((m): m is NonNullable<typeof m> => !!m)
    .map((m) => m.displayName || m.username);
  const label =
    names.length === 0
      ? ""
      : names.length === 1
        ? `${names[0]} is typing…`
        : names.length === 2
          ? `${names[0]} and ${names[1]} are typing…`
          : "Several people are typing…";
  return (
    <div className="typing-indicator" aria-live="polite">
      {label && <span>{label}</span>}
    </div>
  );
}

// In a voice channel's text timeline: one click to join (or a note that
// you're already in it).
function JoinVoiceChip({
  spaceId,
  channelId,
}: {
  spaceId: string;
  channelId: string;
}) {
  const status = useVoiceStore((s) =>
    s.connection?.channelId === channelId ? s.connection.status : null,
  );
  return (
    <button
      type="button"
      className="chip join-voice"
      // A failed join leaves us "in" the channel with nothing connected:
      // the chip goes back to offering the join.
      disabled={status === "connected" || status === "connecting"}
      onClick={() => joinVoice(spaceId, channelId)}
    >
      {status === "connected"
        ? "Connected"
        : status === "connecting"
          ? "Connecting…"
          : "Join voice"}
    </button>
  );
}
