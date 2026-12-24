import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { runCreation } from "../../api/creations";
import { errorText } from "../../api/errors";
import { Field } from "../../components/Field";
import { Modal } from "../../components/Modal";
import type { RunCreationResponse } from "../../gen/stoop/chat/v1/chat_pb";
import {
  CreationModels,
  type Provider,
  useCreationModels,
} from "./CreationModels";
import { CreationView } from "./CreationView";

const examples = [
  [
    "Movie jar",
    "Make a shared jar of movie ideas. Anyone can add a title, see the list, and pick a random movie.",
  ],
  [
    "Team challenge",
    "Make a two-team scoreboard for the Tacos and the Burritos. Give each team a +1 button. First to three wins.",
  ],
  [
    "Flower garden",
    "Make a shared 4 by 4 garden. Tap an empty square to plant a random flower. Count how many flowers we have planted together.",
  ],
];

type Operation = "generate" | "previous" | "preview" | "publish";

export function CreationEditor({
  channelId,
  messageId,
  initial = "",
  version,
  onClose,
}: {
  channelId: string;
  messageId?: string;
  initial?: string;
  version?: number;
  onClose: () => void;
}) {
  const models = useCreationModels();
  const [provider, setProvider] = useState<Provider>("");
  const [prompt, setPrompt] = useState(initial);
  const [draft, setDraft] = useState<RunCreationResponse>();
  const [guest, setGuest] = useState(false);
  const [pending, setPending] = useState<Operation>();
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const editing = !!messageId || !!draft;
  const share = !!draft && !prompt.trim();
  const busy = !!pending;
  async function send(
    operation: Operation,
    extras: {
      guest?: boolean;
      reset?: boolean;
      control?: string;
      input?: string;
    } = {},
  ) {
    if (request.current) return false;
    const controller = new AbortController();
    request.current = controller;
    setPending(operation);
    setError("");
    try {
      const nextGuest = extras.guest ?? (operation === "preview" && guest);
      const result = await runCreation(
        {
          operation,
          channelId,
          messageId,
          draftId: draft?.draftId,
          prompt: operation === "generate" ? prompt.trim() : "",
          provider: operation === "generate" ? provider : "",
          guest: nextGuest,
          ...extras,
        },
        controller.signal,
      );
      if (operation === "publish") {
        onClose();
      } else {
        setGuest(nextGuest);
        setDraft(result);
        if (operation !== "preview") setPrompt("");
      }
      return true;
    } catch (err) {
      if (!controller.signal.aborted) setError(errorText(err));
      return false;
    } finally {
      request.current = null;
      setPending(undefined);
    }
  }
  return createPortal(
    <Modal
      title={messageId ? "Change this for everyone" : "Make a game or tool"}
      onClose={onClose}
      dismissable={pending !== "publish"}
      footer={
        <>
          <button
            type="button"
            className="chip"
            disabled={pending === "publish"}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            disabled={
              busy || (!share && (!prompt.trim() || !models.ready(provider)))
            }
            onClick={() => send(share ? "publish" : "generate")}
          >
            {pending === "generate"
              ? "Making preview…"
              : pending === "publish"
                ? "Saving…"
                : share
                  ? messageId
                    ? "Apply changes"
                    : "Share in channel"
                  : draft
                    ? "Update preview"
                    : "Make preview"}
          </button>
        </>
      }
    >
      <div className="modal-form">
        {draft && (
          <>
            <div className="creation-bar">
              <strong>Private preview</strong>
              <button
                type="button"
                className="chip"
                disabled={busy}
                onClick={() => send("preview", { guest: !guest })}
              >
                {guest ? "Switch to you" : "Try as a friend"}
              </button>
              <button
                type="button"
                className="link"
                disabled={busy}
                onClick={() => send("preview", { reset: true })}
              >
                Reset
              </button>
            </div>
            <div className="creation-card">
              <strong>✦ {draft.title}</strong>
              {guest && <span className="muted small">Playing as Guest</span>}
              <CreationView
                key={draft.draftId}
                json={draft.viewJson}
                busy={busy}
                act={(control, input) => send("preview", { control, input })}
              />
            </div>
            <span className="muted small">
              {messageId
                ? "Your changes will keep the current shared data."
                : "Anyone in this channel can play and change it."}{" "}
              Preview moves stay private.
            </span>
          </>
        )}
        <Field
          label={
            editing ? "What would you change?" : "What should we make together?"
          }
        >
          <textarea
            data-first-focus=""
            rows={draft ? 2 : 4}
            maxLength={1000}
            placeholder={
              editing
                ? "Add a way to undo the last move…"
                : "Describe what people can do and what happens next…"
            }
            disabled={busy}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </Field>
        <CreationModels
          models={models}
          provider={provider}
          choose={setProvider}
          disabled={busy}
          purpose={editing ? "edit" : "add"}
        />
        {!editing && (
          <div className="creation-examples">
            {examples.map(([name, idea]) => (
              <button
                key={name}
                type="button"
                disabled={busy}
                className="chip"
                onClick={() => setPrompt(idea)}
              >
                {name}
              </button>
            ))}
          </div>
        )}
        {messageId &&
          !draft &&
          version !== undefined &&
          version > 1 &&
          !prompt.trim() && (
            <button
              type="button"
              className="link"
              disabled={busy}
              onClick={() => send("previous")}
            >
              Preview rules from version {version - 1}
            </button>
          )}
        {pending === "generate" && (
          <div role="status" className="creation-progress">
            Writing and testing a private preview. This can take a minute.
          </div>
        )}
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
      </div>
    </Modal>,
    document.body,
  );
}
