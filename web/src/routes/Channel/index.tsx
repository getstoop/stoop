import { useNavigate, useParams, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useChannelItems, useOpenView } from "../../api/channelLog";
import { channelNameText, isAnnouncement } from "../../api/channels";
import { useChannelRecord, useDirectMessages } from "../../api/dms";
import { useMe, useSpaces } from "../../api/queries";
import { ChannelGlyph } from "../../components/ChannelGlyph";
import { ChannelName } from "../../components/ChannelName";
import { PeopleButton } from "../../components/ChannelPeople";
import { ChannelTopic } from "../../components/ChannelTopic";
import { MenuButton } from "../../components/MenuButton";
import { PinnedMessages } from "../../components/PinnedMessages";
import { SearchLauncher } from "../../components/SearchLauncher";
import { VoiceStage } from "../../components/VoiceStage";
import { useStageFullscreen } from "../../components/VoiceStage/useStageFullscreen";
import { dmClosedOther, dmIsGroup, dmIsNotes, dmTitle } from "../../core/dms";
import { canPost, canStartThreads } from "../../core/permissions";
import { ChannelKind } from "../../gen/stoop/chat/v1/channel_pb";
import type { Message } from "../../gen/stoop/chat/v1/message_pb";
import { useMarkChannelRead } from "../../hooks/useMarkChannelRead";
import { useNarrowScreen } from "../../hooks/useNarrowScreen";
import { useSidePanelStore } from "../../stores/sidePanel";
import { tabFromSearch, tabSearch } from "../Activity/cards";
import { DMTitle } from "../DirectMessages/DMTitle";
import { AccountClosed } from "./AccountClosed";
import { isBeingRead } from "./beingRead";
import { Composer } from "./Composer";
import { MessageList } from "./MessageList";
import { PostingClosed } from "./PostingClosed";
import { TypingIndicator } from "./TypingIndicator";
import { useLanding, useLink, useListLanding } from "./useLanding";
import { useRestoredQuote } from "./useRestoredQuote";
import { isChatOf, useVoiceChat } from "./useVoiceChat";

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
  // A 1:1 with someone who deleted their account or whose account is
  // deactivated: read-only, no threads.
  const closedOther = dmClosedOther(dm, me?.id);
  const link = useLink(channelId);
  // A voice room always shows its stage, joined or not; the connection
  // decides what it shows (VoiceStage).
  const stage = channel?.kind === ChannelKind.VOICE;
  // On a wide screen the stage has the pane and the chat moves to the
  // side panel; on a phone it stays under the stage unless hidden. A
  // text channel always has its timeline.
  const { inPanel, chatHidden, toggleChat } = useVoiceChat(
    stage,
    spaceId,
    channelId,
    link.reveal,
  );
  const hideChat = stage && (inPanel || chatHidden);
  // A full-screen stage covers its chat, wherever the chat is; showing
  // the chat leaves full screen.
  const stageFull = useStageFullscreen();
  const chatShown = !chatHidden && !stageFull;
  // The room's page without its chat: hidden, replaced (a thread in the
  // panel) or covered. Its timeline is not drawn, and coming back is
  // opening the channel again.
  const away = stage && !chatShown;
  // Where the timeline lands: a linked message, and the "New messages"
  // line from the read marker as it was when the timeline came on screen.
  const landing = useLanding(channelId, channel, link.jump, away);
  const list = useListLanding(landing);
  const jumpTarget = list.jumpTarget;
  // The channel's log, held while this page shows it: its newest page, the
  // page around the read marker when the first unread message is older
  // than that, the oldest page of a conversation never opened, or for a
  // link the page around the message (the list's jump brings it).
  useOpenView(
    { channelId },
    jumpTarget,
    landing.newAfterId === null
      ? null
      : { markerId: landing.newAfterId, myUserId: me?.id, dm: isDM },
    away,
  );
  const messages = useChannelItems(channelId);
  // Deleted (or never existed), or its space is no longer the reader's
  // (left, removed, deleted; its channel list then never loads): back to
  // the space's first channel, or the DM list; inside Activity, which no
  // space layout guards, to Activity with nothing open.
  const navigate = useNavigate();
  const inActivity = useRouterState({
    select: (s) => s.location.pathname.startsWith("/activity/"),
  });
  const gone = (loaded && !channel) || (!!spaceId && !!spaces && !space);
  useEffect(() => {
    if (!gone) return;
    if (inActivity) {
      navigate({
        to: "/activity",
        search: (prev) => ({
          tab: tabSearch(tabFromSearch(prev.tab)),
        }),
        replace: true,
      });
    } else if (spaceId) {
      navigate({ to: "/s/$spaceId", params: { spaceId }, replace: true });
    } else {
      navigate({ to: "/dm", replace: true });
    }
  }, [gone, navigate, spaceId, inActivity]);
  // Whether a space's channel is a voice room is known only from its
  // record; until then no timeline is drawn, so a voice room's chat never
  // takes the pane, even for a moment. The page holds the log meanwhile.
  const known = isDM || !!channel;
  const onToggleChat = () => {
    if (!stageFull) return toggleChat();
    document.exitFullscreen();
    if (chatHidden) toggleChat();
  };
  // On a narrow screen an open side panel is over the whole page, unless
  // what it shows is this room's own chat.
  const narrow = useNarrowScreen();
  const panelOther = useSidePanelStore(
    (s) => !!s.open && !isChatOf(s.open, channelId),
  );
  const covered = narrow && panelOther;
  // The channel is read only while its timeline is on screen: here, or
  // in the side panel beside the stage. A stage without its chat leaves
  // it unread, and so do a panel over the page, a link's jump until it
  // lands, and a thread's link until the reader turns to the channel beside
  // the thread.
  useMarkChannelRead(
    spaceId,
    channelId,
    isBeingRead({
      known,
      stage,
      chatShown,
      covered,
      jumpTarget,
      backdrop: link.backdrop,
    }),
  );
  // The message being replied to, if any; cleared on send or Esc.
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: drop a pending reply or edit when switching channels
  useEffect(() => {
    setReplyTo(null);
    setEditingId(null);
  }, [channelId]);
  // The list takes the open editor with it.
  useEffect(() => {
    if (away) setEditingId(null);
  }, [away]);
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
        {channel?.private && <PeopleButton channel={channel} />}
        {!isDM && <PinnedMessages spaceId={spaceId} channelId={channelId} />}
        {!isDM && <SearchLauncher spaceId={spaceId} channelId={channelId} />}
      </header>
      {stage && (
        <VoiceStage
          spaceId={spaceId}
          channelId={channelId}
          fill={hideChat}
          chatHidden={!chatShown}
          onToggleChat={onToggleChat}
        />
      )}
      {known && !hideChat && (
        <>
          {!away && (
            <MessageList
              key={channelId}
              spaceId={spaceId}
              channelId={channelId}
              channelName={title}
              channelLabel={label}
              dm={isDM}
              group={isGroup}
              notes={isNotes}
              {...list}
              onReaderScroll={
                link.backdrop && !jumpTarget ? link.turnTo : undefined
              }
              editingId={editingId}
              onEdit={setEditingId}
              onReply={setReplyTo}
              threadsAllowed={!closedOther && canStartThreads(space, channel)}
              readOnly={!!closedOther}
            />
          )}
          {closedOther ? (
            <AccountClosed other={closedOther} />
          ) : canPost(space, channel) ? (
            <Composer
              channelId={channelId}
              channelName={title}
              channelLabel={label}
              dm={isDM}
              group={isGroup}
              notes={isNotes}
              announcement={isAnnouncement(channel)}
              textChannel={!isDM && channel?.kind === ChannelKind.TEXT}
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
