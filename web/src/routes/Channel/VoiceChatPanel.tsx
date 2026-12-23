import { useParams } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useChannelItems } from "../../api/channelLog";
import { channelNameText, isAnnouncement } from "../../api/channels";
import { useChannelRecord } from "../../api/dms";
import { useMe, useSpaces } from "../../api/queries";
import { ChannelName } from "../../components/ChannelName";
import { usePanelMotion } from "../../components/SidePanel/context";
import { SidePanelFrame } from "../../components/SidePanel/SidePanelFrame";
import { useStageFullscreen } from "../../components/VoiceStage/useStageFullscreen";
import { canPost, canStartThreads } from "../../core/permissions";
import type { Message } from "../../gen/stoop/chat/v1/message_pb";
import { useNarrowScreen } from "../../hooks/useNarrowScreen";
import { useSidePanelStore } from "../../stores/sidePanel";
import { Composer } from "./Composer";
import { MessageList } from "./MessageList";
import { PostingClosed } from "./PostingClosed";
import { TypingIndicator } from "./TypingIndicator";
import { useChatLanding } from "./useLanding";
import { useRestoredQuote } from "./useRestoredQuote";
import { isChatOf } from "./useVoiceChat";

// A voice room's chat in the side panel beside its stage, joined or not
// (useVoiceChat opens and closes it). Params: spaceId, channelId.
export function VoiceChatPanel({ params }: { params: Record<string, string> }) {
  const { spaceId = "", channelId = "" } = params;
  // It belongs to the room's page: restored from a reload onto another
  // page, it closes.
  const page = useParams({ strict: false }) as { channelId?: string };
  const here = page.channelId === channelId;
  useEffect(() => {
    if (here) return;
    const store = useSidePanelStore.getState();
    if (isChatOf(store.open, channelId)) store.close();
  }, [here, channelId]);
  if (!here) return null;
  return <Chat spaceId={spaceId} channelId={channelId} />;
}

// The page holds the room's log (useOpenView) and works out where it
// lands; this timeline takes the same landing as the page's own would.
// Behind a full-screen stage there is no timeline, as when the chat is
// hidden, so leaving full screen opens it as showing it does.
function Chat({ spaceId, channelId }: { spaceId: string; channelId: string }) {
  const { leaving } = usePanelMotion();
  const landing = useChatLanding(channelId, leaving);
  const covered = useStageFullscreen();
  // Sliding out as the window narrows, its list is under the stage by now.
  const moved = useNarrowScreen() && leaving;
  const messages = useChannelItems(channelId);
  const { channel } = useChannelRecord(spaceId, channelId);
  const { data: spaces } = useSpaces();
  const space = spaces?.find((s) => s.id === spaceId);
  const { data: me } = useMe();
  const title = channel ? channelNameText(channel) : "";
  const label = channel ? <ChannelName channel={channel} /> : title;
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  // The list takes the open editor with it.
  useEffect(() => {
    if (covered) setEditingId(null);
  }, [covered]);
  const restoreQuote = useRestoredQuote(channelId, undefined, setReplyTo);
  const editLast = () => {
    const mine = messages.filter((m) => !m.event && m.author?.id === me?.id);
    const last = mine[mine.length - 1];
    if (last) setEditingId(last.id);
  };

  return (
    <SidePanelFrame
      title="Chat"
      subtitle={label}
      footer={
        <>
          {canPost(space, channel) ? (
            <Composer
              channelId={channelId}
              channelName={title}
              channelLabel={label}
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
      }
    >
      {!covered && !moved && (
        <MessageList
          key={channelId}
          spaceId={spaceId}
          channelId={channelId}
          channelName={title}
          channelLabel={label}
          {...landing}
          editingId={editingId}
          onEdit={setEditingId}
          onReply={setReplyTo}
          threadsAllowed={canStartThreads(space, channel)}
        />
      )}
    </SidePanelFrame>
  );
}
