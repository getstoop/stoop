import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { integrationsClient } from "../../api/clients";
import {
  BOT_GROUP_LABELS,
  BOT_TOKEN_OPTIONS,
  canCreate,
  permissionsFor,
} from "../../api/tokenOptions";
import type { Bot } from "../../gen/stoop/integrations/v1/bot_pb";
import { useFieldErrors } from "../../hooks/useFieldErrors";
import { Field } from "../Field";
import { Modal } from "../Modal";
import { PermissionPicker } from "../PermissionPicker";
import { Select } from "../Select";
import type { Secret } from "./SecretModal";

// A bearer token for a bot, bound to one space the bot is in and
// carrying only that space's permissions. Unlike a personal token it
// never expires; revoke it instead.
export function NewBotTokenModal({
  bot,
  spaceName,
  onClose,
  onCreated,
}: {
  bot: Bot;
  spaceName: (id: string) => string | undefined;
  onClose: () => void;
  onCreated: (secret: Secret) => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [spaceId, setSpaceId] = useState("");
  const [keys, setKeys] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const form = useFieldErrors(["name", "spaceId"]);
  const formId = useId();
  const chosen = spaceId || bot.spaceIds[0] || "";
  const ready = canCreate({ name, keys }) && chosen !== "";

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    form.begin();
    try {
      const res = await integrationsClient.createBotToken({
        botUserId: bot.id,
        name: name.trim(),
        spaceId: chosen,
        permissions: permissionsFor(keys),
      });
      await queryClient.invalidateQueries({ queryKey: ["bots"] });
      onCreated({
        kind: "token",
        name: res.token?.name ?? name.trim(),
        secret: res.secret,
      });
    } catch (err) {
      form.fail(err);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`New token for ${bot.displayName || bot.username}`}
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
            Create token
          </button>
        </>
      }
    >
      <form
        id={formId}
        ref={form.formRef}
        className="modal-body token-form"
        onSubmit={create}
      >
        <p className="hint">It doesn't expire; revoke it when it's done.</p>
        <Field label="Name" error={form.errors.name}>
          <input
            name="bot-token-name"
            value={name}
            maxLength={50}
            placeholder="e.g. mirror to Matrix"
            onChange={(e) => setName(e.target.value)}
            // biome-ignore lint/a11y/noAutofocus: the first field of the dialog
            autoFocus
          />
        </Field>
        <Field label="Space" error={form.errors.spaceId}>
          <Select
            name="bot-token-space"
            value={chosen}
            onChange={(e) => setSpaceId(e.target.value)}
            required
          >
            {bot.spaceIds.map((id) => (
              <option key={id} value={id}>
                {spaceName(id) ?? id}
              </option>
            ))}
          </Select>
        </Field>
        {bot.spaceIds.length === 0 && (
          <p className="error">Add the bot to a space first.</p>
        )}
        <PermissionPicker
          options={BOT_TOKEN_OPTIONS}
          groupLabels={BOT_GROUP_LABELS}
          selected={keys}
          onChange={setKeys}
        />
        {form.formError && (
          <p className="error" role="alert">
            {form.formError}
          </p>
        )}
      </form>
    </Modal>
  );
}
