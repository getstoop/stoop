import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useChannelItems, useOpenView } from "../../api/channelLog";
import { chatClient } from "../../api/clients";
import { errorText } from "../../api/errors";
import { useChannels } from "../../api/queries";
import { StudioEntry } from "./ActivityBody";
import { Mark } from "./Art";

export function DesktopChat({
  spaceId,
  channelId,
  close,
}: {
  spaceId: string;
  channelId: string;
  close: () => void;
}) {
  const { data: channels } = useChannels(spaceId);
  const name = channels?.find((c) => c.id === channelId)?.name;
  useOpenView({ channelId });
  const messages = useChannelItems(channelId)
    .filter((m) => m.content)
    .slice(-50);
  const end = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const latest = messages.at(-1)?.id;
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll only on arrival.
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [latest]);
  return (
    <aside className="desk-panel">
      <header>
        <strong># {name}</strong>
        <button type="button" onClick={close} aria-label="Close chat">
          <Mark name="close" />
        </button>
      </header>
      <div className="studio-conversation">
        {messages.map((m) => (
          <div key={m.id}>
            <b>{m.author?.displayName || m.author?.username}</b>
            <p>{m.content}</p>
          </div>
        ))}
        {!messages.length && <p>No messages yet</p>}
        <div ref={end} />
      </div>
      {error && <p role="alert">{error}</p>}
      <StudioEntry
        label={`Message #${name}`}
        button="Send"
        disabled={busy}
        send={async (content) => {
          setBusy(true);
          setError("");
          try {
            await chatClient.sendMessage({ channelId, content });
            return true;
          } catch (e) {
            setError(errorText(e));
            return false;
          } finally {
            setBusy(false);
          }
        }}
      />
      <Link to="/s/$spaceId/c/$channelId" params={{ spaceId, channelId }}>
        Open full channel →
      </Link>
    </aside>
  );
}
