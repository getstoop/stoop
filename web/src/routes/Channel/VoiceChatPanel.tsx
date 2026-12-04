import { useEffect, useState } from "react";
import { useChannelItems, useOpenView } from "../../api/channelLog";
import { channelNameText, isAnnouncement } from "../../api/channels";
import { useChannelRecord } from "../../api/dms";
import { useMe, useSpaces } from "../../api/queries";
import { ChannelName } from "../../components/ChannelName";
import { SidePanelFrame } from "../../components/SidePanel/SidePanelFrame";
import { canPost, canStartThreads } from "../../core/permissions";
import type { Message } from "../../gen/stoop/chat/v1/message_pb";
import { useSidePanelStore } from "../../stores/sidePanel";
import { useVoiceStore } from "../../stores/voice";
import { Composer } from "./Composer";
import { MessageList } from "./MessageList";
import { PostingClosed } from "./PostingClosed";
import { TypingIndicator } from "./TypingIndicator";
import { useRestoredQuote } from "./useRestoredQuote";

// A voice room's chat in the side panel while we are on its stage
// (useVoiceChat opens and closes it). Params: spaceId, channelId.
export function VoiceChatPanel({ params }: { params: Record<string, string> }) {
  const { spaceId = "", channelId = "" } = params;
  // Restored from a reload, there is no stage for it to belong to.
  const onStage = useVoiceStore((s) => s.connection?.channelId === channelId);
  const close = useSidePanelStore((s) => s.close);
  useEffect(() => {
    if (!onStage) close();
  }, [onStage, close]);
  if (!onStage) return null;
  return <Chat spaceId={spaceId} channelId={channelId} />;
}

function Chat({ spaceId, channelId }: { spaceId: string; channelId: string }) {
  useOpenView({ channelId });
  const messages = useChannelItems(channelId);
  const { channel } = useChannelRecord(spaceId, channelId);
  const { data: spaces } = useSpaces();
  const space = spaces?.find((s) => s.id === spaceId);
  const { data: me } = useMe();
  const title = channel ? channelNameText(channel) : "";
  const label = channel ? <ChannelName channel={channel} /> : title;
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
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
      <MessageList
        key={channelId}
        spaceId={spaceId}
        channelId={channelId}
        channelName={title}
        channelLabel={label}
        newAfterId={null}
        editingId={editingId}
        onEdit={setEditingId}
        onReply={setReplyTo}
        threadsAllowed={canStartThreads(space, channel)}
      />
    </SidePanelFrame>
  );
}
