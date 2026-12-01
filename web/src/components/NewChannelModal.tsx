import { type FormEvent, useId, useState } from "react";
import { CHANNEL_NAME_HINT, MAX_CHANNEL_NAME } from "../api/channels";
import { chatClient } from "../api/clients";
import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import {
  ChannelKind,
  ChannelPostPolicy,
} from "../gen/stoop/chat/v1/channel_pb";
import { useFieldErrors } from "../hooks/useFieldErrors";
import { Field } from "./Field";
import { Modal } from "./Modal";
import { Switch } from "./Switch";

// A new text or voice channel: its name, and whether it is private. A
// private channel is made that way and stays that way. A text channel can
// start as an announcement channel instead; it can't be both, so either
// switch, once on, disables the other and says why.
export function NewChannelModal({
  spaceId,
  voice = false,
  onClose,
  onCreated,
}: {
  spaceId: string;
  voice?: boolean;
  onClose: () => void;
  onCreated: (channel: Channel) => void;
}) {
  const formId = useId();
  const [name, setName] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [announcementOn, setAnnouncement] = useState(false);
  // A voice channel is never one, whatever the switch last held.
  const announcement = announcementOn && !voice;
  const [busy, setBusy] = useState(false);
  const form = useFieldErrors(["name", "private", "postPolicy"]);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    form.begin();
    try {
      const res = await chatClient.createChannel({
        spaceId,
        name: name.trim(),
        kind: voice ? ChannelKind.VOICE : ChannelKind.TEXT,
        private: isPrivate,
        postPolicy: announcement ? ChannelPostPolicy.ADMINS : undefined,
      });
      if (res.channel) onCreated(res.channel);
      onClose();
    } catch (err) {
      form.fail(err);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={voice ? "New voice channel" : "New channel"}
      onClose={onClose}
      small
      footer={
        <>
          <button type="button" className="chip" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            form={formId}
            className="primary"
            disabled={busy || !name.trim()}
          >
            Create
          </button>
        </>
      }
    >
      <form
        id={formId}
        ref={form.formRef}
        className="modal-form new-channel-form"
        onSubmit={create}
      >
        <Field
          label={voice ? "Voice channel name" : "Channel name"}
          counter={`${name.length} / ${MAX_CHANNEL_NAME}`}
          hint={CHANNEL_NAME_HINT}
          error={form.errors.name}
        >
          <input
            name="channel-name"
            value={name}
            maxLength={MAX_CHANNEL_NAME}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <label className="toggle-row">
          <Switch
            name="channel-private"
            checked={isPrivate}
            disabled={announcement}
            onChange={(event) => setIsPrivate(event.target.checked)}
          />
          <span>
            Private
            <span className="hint">
              {announcement
                ? "An announcement channel can't be private."
                : "Only people you add can see it. This can't be changed later."}
            </span>
          </span>
        </label>
        {!voice && (
          <label className="toggle-row">
            <Switch
              name="channel-announcement"
              checked={announcement}
              disabled={isPrivate}
              onChange={(event) => setAnnouncement(event.target.checked)}
            />
            <span>
              Announcement channel
              <span className="hint">
                {isPrivate
                  ? "A private channel can't be an announcement channel."
                  : "Only admins and bots post. Everyone else can still react."}
              </span>
            </span>
          </label>
        )}
        {(form.errors.private || form.errors.postPolicy || form.formError) && (
          <p className="error" role="alert">
            {form.errors.private ?? form.errors.postPolicy ?? form.formError}
          </p>
        )}
      </form>
    </Modal>
  );
}
