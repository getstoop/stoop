import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useOpenView } from "../../api/channelLog";
import { chatClient } from "../../api/clients";
import { useChannelRecord } from "../../api/dms";
import { useMe, useSpaces } from "../../api/queries";
import { useDesktop } from "../../api/studio";
import { isAlerting } from "../../api/unreads";
import {
  ChatBubbleIcon,
  ClockIcon,
  ExternalLinkIcon,
} from "../../components/Icons";
import { usePanelMotion } from "../../components/SidePanel/context";
import { SidePanelFrame } from "../../components/SidePanel/SidePanelFrame";
import { badgeCount } from "../../core/unreads";
import { useMarkChannelRead } from "../../hooks/useMarkChannelRead";
import { openSidePanel, useSidePanelStore } from "../../stores/sidePanel";
import { useLanding } from "../Channel/useLanding";
import { ChannelChat } from "../Channel/VoiceChatPanel";

type Room = { spaceId: string; appId: string };
type Change = {
  id: number;
  appId?: string;
  by?: string;
  summary: string;
  at: string;
  note?: string;
};

export function ChatToggle({
  spaceId,
  appId,
  channelId,
}: Room & { channelId: string }) {
  const panel = useSidePanelStore((s) => s.open);
  const open =
    panel?.kind === "appChat" &&
    panel.params.spaceId === spaceId &&
    panel.params.appId === appId;
  const { channel } = useChannelRecord(spaceId, channelId);
  const cache = useQueryClient();
  const unread =
    channel && isAlerting(cache, spaceId, channel) ? channel.unreadCount : 0;
  const label = open ? "Hide chat" : "Show chat";
  return (
    <button
      type="button"
      className="chip app-chat-toggle"
      aria-expanded={open}
      aria-label={unread ? label + ", " + unread + " unread" : label}
      title={label}
      onClick={() =>
        open
          ? useSidePanelStore.getState().close()
          : openSidePanel("appChat", { spaceId, appId })
      }
    >
      <ChatBubbleIcon />
      <span className="app-chat-label">Chat</span>
      {unread > 0 && (
        <span className="channel-badge">{badgeCount(unread)}</span>
      )}
    </button>
  );
}

// Derive the chat ID from the live space, never from the generated app or
// persisted side panel params. Switching rooms cannot send into the old one.
export function AppChatPanel({ params }: { params: Record<string, string> }) {
  const { spaceId = "", appId = "" } = params;
  const page = useParams({ strict: false }) as Partial<Room>;
  const here = page.spaceId === spaceId && page.appId === appId;
  const { desk, loading } = useDesktop(spaceId);
  const room = desk?.windows.find((w) => w.id === appId);
  const [changes, setChanges] = useState(false);
  useEffect(() => {
    if (here && (loading || room?.chatId)) return;
    const store = useSidePanelStore.getState();
    if (store.open?.kind === "appChat" && store.open.params === params)
      store.close();
  }, [here, loading, room?.chatId, params]);
  if (!here || !room?.chatId) return null;
  const channelId = room.chatId;
  if (changes)
    return (
      <SidePanelFrame
        title="Changes"
        subtitle={room.title}
        actions={
          <button
            type="button"
            className="chip app-chat-action"
            onClick={() => setChanges(false)}
          >
            <ChatBubbleIcon />
            Chat
          </button>
        }
      >
        <Log spaceId={spaceId} appId={appId} />
      </SidePanelFrame>
    );
  return (
    <Conversation
      spaceId={spaceId}
      channelId={channelId}
      title={room.title}
      showChanges={() => setChanges(true)}
    />
  );
}

function Conversation({
  spaceId,
  channelId,
  title,
  showChanges,
}: {
  spaceId: string;
  channelId: string;
  title: string;
  showChanges: () => void;
}) {
  const { channel } = useChannelRecord(spaceId, channelId);
  const { data: me } = useMe();
  const { leaving } = usePanelMotion();
  const landing = useLanding(channelId, channel, null, leaving);
  useOpenView(
    { channelId },
    undefined,
    landing.newAfterId === null
      ? null
      : { markerId: landing.newAfterId, myUserId: me?.id },
    leaving,
  );
  useMarkChannelRead(spaceId, channelId, !!channel && !leaving);
  return (
    <ChannelChat
      spaceId={spaceId}
      channelId={channelId}
      appTitle={title}
      actions={
        <>
          <button
            type="button"
            className="chip app-chat-action"
            onClick={showChanges}
          >
            <ClockIcon />
            Changes
          </button>
          <Link
            to="/s/$spaceId/c/$channelId"
            params={{ spaceId, channelId }}
            className="icon-button"
            title="Expand chat"
            aria-label="Expand chat"
          >
            <ExternalLinkIcon />
          </Link>
        </>
      }
    />
  );
}

// Full conversation links (including search results and notifications) use
// the normal message route, with a way back to the live app.
export function ReturnToApp({
  spaceId,
  channelId,
}: {
  spaceId: string;
  channelId: string;
}) {
  const { desk } = useDesktop(spaceId);
  const room = desk?.windows.find((w) => w.chatId === channelId);
  if (!room) return null;
  return (
    <Link
      className="chip app-chat-action"
      to="/s/$spaceId/apps/$appId"
      params={{ spaceId, appId: room.id }}
    >
      Open app
    </Link>
  );
}

export function SpaceChangesPanel({
  params,
}: {
  params: Record<string, string>;
}) {
  const spaceId = params.spaceId || "";
  const page = useParams({ strict: false }) as Partial<Room>;
  const { data: spaces } = useSpaces();
  const here = page.spaceId === spaceId;
  useEffect(() => {
    const store = useSidePanelStore.getState();
    if (
      !here &&
      store.open?.kind === "spaceChanges" &&
      store.open.params === params
    )
      store.close();
  }, [here, params]);
  if (!here) return null;
  return (
    <SidePanelFrame
      title="Space changes"
      subtitle={spaces?.find((s) => s.id === spaceId)?.name}
    >
      <Log spaceId={spaceId} />
    </SidePanelFrame>
  );
}

function Log({ spaceId, appId }: { spaceId: string; appId?: string }) {
  const [all, setAll] = useState(!appId);
  const filter = all ? "" : appId;
  const { desk } = useDesktop(spaceId);
  // The layout only advances on a publish or a layout edit, never a move.
  const changes = useQuery({
    queryKey: ["space-changes", spaceId, filter, desk?.layout],
    queryFn: async () =>
      JSON.parse(
        (
          await chatClient.studio({
            spaceId,
            appId: filter,
            operation: "changes",
          })
        ).desktopJson,
      ) as Change[],
    staleTime: 0,
  });
  return (
    <div className="app-changes">
      {appId && (
        <fieldset className="app-change-scope" aria-label="Show changes for">
          <button
            type="button"
            aria-pressed={!all}
            onClick={() => setAll(false)}
          >
            This app
          </button>
          <button type="button" aria-pressed={all} onClick={() => setAll(true)}>
            Whole space
          </button>
        </fieldset>
      )}
      {changes.isLoading ? (
        <p>Loading changes…</p>
      ) : changes.isError ? (
        <p role="alert">
          Couldn’t load changes.{" "}
          <button
            type="button"
            className="link"
            onClick={() => void changes.refetch()}
          >
            Try again
          </button>
        </p>
      ) : changes.data?.length ? (
        <ol>
          {changes.data.map((c) => (
            <li key={c.id}>
              <time dateTime={c.at}>
                {new Date(c.at).toLocaleString(undefined, {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </time>
              <p>
                <strong>{c.by ? "@" + c.by : "Someone"}</strong> {c.summary}
              </p>
              {c.note && <blockquote>{c.note}</blockquote>}
            </li>
          ))}
        </ol>
      ) : (
        <p>
          {all
            ? "No public changes recorded yet."
            : "No changes recorded for this app yet."}
        </p>
      )}
      <p className="muted">
        Keeps the latest 200 public changes across the space. Private drafts,
        messages and game moves stay out of this log.
      </p>
    </div>
  );
}
