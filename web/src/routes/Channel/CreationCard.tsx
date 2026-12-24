import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { runCreation } from "../../api/creations";
import { errorText } from "../../api/errors";
import type { Message } from "../../gen/stoop/chat/v1/message_pb";
import { CreationEditor } from "./CreationEditor";
import { CreationView } from "./CreationView";

export function CreationCard({
  message,
  myUserId,
}: {
  message: Message;
  myUserId?: string;
}) {
  const { channelId, id: messageId } = message;
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const {
    data,
    error: loadError,
    refetch,
  } = useQuery({
    queryKey: [
      "creation",
      channelId,
      messageId,
      myUserId,
      message.creationRevision,
    ],
    queryFn: ({ signal }) =>
      runCreation({ operation: "view", channelId, messageId }, signal),
    placeholderData: keepPreviousData,
    retry: false,
    gcTime: 30_000,
  });

  async function play(control: string, input?: string) {
    if (!data || busy) return false;
    setBusy(true);
    setError("");
    try {
      await runCreation({
        operation: "play",
        channelId,
        messageId,
        revision: data.revision,
        control,
        input,
      });
      return true;
    } catch (err) {
      setError(errorText(err));
      void refetch();
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="creation-card">
      {data && (
        <>
          {message.content !== `✦ ${data.title}` && (
            <strong>{data.title}</strong>
          )}
          <CreationView
            json={data.viewJson}
            busy={busy || data.revision < message.creationRevision}
            act={play}
          />
        </>
      )}
      {!data && !loadError && <span className="muted">Opening…</span>}
      {(loadError || error) && (
        <div className="error" role="alert">
          {loadError ? errorText(loadError) : error}
        </div>
      )}
      <div className="creation-bar">
        <span>
          {data ? `Version ${data.version}` : "Shared creation"}
          {data?.editor && ` by @${data.editor}`}
        </span>
        {loadError && (
          <button type="button" className="link" onClick={() => void refetch()}>
            Retry
          </button>
        )}
        <button type="button" className="chip" onClick={() => setEditing(true)}>
          Change this
        </button>
      </div>
      {editing && (
        <CreationEditor
          channelId={channelId}
          messageId={messageId}
          version={data?.version}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  );
}
