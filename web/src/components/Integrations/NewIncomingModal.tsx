import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { integrationsClient } from "../../api/clients";
import { absoluteHookUrl } from "../../api/integrations";
import { serverOrigin } from "../../api/origin";
import { useChannels } from "../../api/queries";
import {
  ChannelKind,
  ChannelPostPolicy,
} from "../../gen/stoop/chat/v1/channel_pb";
import type { Space } from "../../gen/stoop/chat/v1/space_pb";
import { useFieldErrors } from "../../hooks/useFieldErrors";
import { Field } from "../Field";
import { Modal } from "../Modal";
import { Select } from "../Select";
import { Switch } from "../Switch";
import type { Secret } from "./SecretModal";

// New incoming webhook: a name, the channel it posts into, the bot it
// posts as (one already in the space that runs; a webhook never makes a
// bot), whether, into an announcement channel, it may post there, and
// whether it may use @channel and @here.
export function NewIncomingModal({
  space,
  bots,
  onClose,
  onCreated,
}: {
  space: Space;
  // The running bots in the space, which the webhook may post as.
  bots: { id: string; label: string }[];
  onClose: () => void;
  onCreated: (secret: Secret) => void;
}) {
  const queryClient = useQueryClient();
  const { data: channels } = useChannels(space.id);
  const text = (channels ?? []).filter((c) => c.kind !== ChannelKind.VOICE);
  const [name, setName] = useState("");
  const [channelId, setChannelId] = useState("");
  const [botUserId, setBotUserId] = useState("");
  const [notify, setNotify] = useState(false);
  // Into an announcement channel the hook posts only with this, so it
  // starts on there, and again whenever the channel changes.
  const [announce, setAnnounce] = useState(true);
  const [busy, setBusy] = useState(false);
  const form = useFieldErrors(["name", "channelId", "botUserId"]);
  const formId = useId();
  const chosenChannel = channelId || text[0]?.id || "";
  const chosenBot = botUserId || bots[0]?.id || "";
  const target = text.find((c) => c.id === chosenChannel);
  const announcement = target?.postPolicy === ChannelPostPolicy.ADMINS;
  const ready = name.trim() !== "" && chosenChannel !== "" && chosenBot !== "";

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    form.begin();
    try {
      const res = await integrationsClient.createIncoming({
        channelId: chosenChannel,
        name: name.trim(),
        botUserId: chosenBot,
        notifyEntireChannel: notify,
        postAnnouncements: announcement && announce,
      });
      await queryClient.invalidateQueries({ queryKey: ["webhooks"] });
      await queryClient.invalidateQueries({ queryKey: ["bots"] });
      await queryClient.invalidateQueries({ queryKey: ["members", space.id] });
      onCreated({
        kind: "hook",
        name: res.webhook?.name ?? name.trim(),
        url: absoluteHookUrl(res.url, serverOrigin() || window.location.origin),
      });
    } catch (err) {
      form.fail(err);
      setBusy(false);
    }
  };

  return (
    <Modal
      title="New incoming webhook"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="chip" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            form={formId}
            className="primary"
            disabled={busy || !ready}
          >
            Create webhook
          </button>
        </>
      }
    >
      <form
        id={formId}
        ref={form.formRef}
        className="modal-body integration-form"
        onSubmit={create}
      >
        <p className="hint">
          A URL that posts into one channel. Paste it into anything with a
          webhook URL field, from an uptime monitor to a CI runner, or curl it.
        </p>
        <Field label="Name" error={form.errors.name}>
          <input
            name="hook-name"
            value={name}
            maxLength={50}
            placeholder="e.g. Uptime Kuma"
            onChange={(e) => setName(e.target.value)}
            // biome-ignore lint/a11y/noAutofocus: the first field of the dialog
            autoFocus
          />
        </Field>
        <Field
          label="Posts into"
          hint={
            target?.private
              ? "The webhook's bot will be added to this channel."
              : undefined
          }
          error={form.errors.channelId}
        >
          <Select
            name="hook-channel"
            value={chosenChannel}
            onChange={(e) => {
              setChannelId(e.target.value);
              setAnnounce(true);
            }}
          >
            {text.map((c) => (
              <option key={c.id} value={c.id}>
                {c.private ? `${c.name} (private)` : `# ${c.name}`}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Posts as"
          hint={
            <>
              Only bots already in this space are listed; add one from Server
              admin → Integrations first.
            </>
          }
          error={form.errors.botUserId}
        >
          <Select
            name="hook-bot"
            value={chosenBot}
            disabled={bots.length === 0}
            onChange={(e) => setBotUserId(e.target.value)}
          >
            {bots.map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
              </option>
            ))}
          </Select>
        </Field>
        {announcement && (
          <label className="toggle-row">
            <Switch
              name="hook-announce"
              checked={announce}
              onChange={(e) => setAnnounce(e.target.checked)}
            />
            <span>
              May post in #{target?.name}
              <span className="hint">
                It's an announcement channel, so the webhook needs this to post
                there.
              </span>
            </span>
          </label>
        )}
        <label className="toggle-row">
          <Switch
            name="hook-notify"
            checked={notify}
            onChange={(e) => setNotify(e.target.checked)}
          />
          <span>
            May use @channel and @here
            <span className="hint">
              Lets @channel and @here in its posts ping the channel.
            </span>
          </span>
        </label>
        {form.formError && (
          <p className="error" role="alert">
            {form.formError}
          </p>
        )}
      </form>
    </Modal>
  );
}
