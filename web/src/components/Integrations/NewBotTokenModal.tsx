import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { integrationsClient } from "../../api/clients";
import { botMayText, botPermissionsFor } from "../../core/botPermissions";
import type { Bot } from "../../gen/stoop/integrations/v1/bot_pb";
import { useFieldErrors } from "../../hooks/useFieldErrors";
import { Modal } from "../Modal";
import type { Secret } from "./SecretModal";
import { TokenFields } from "./TokenFields";

// A bearer token for a bot: one space the bot is in, a name, and what it
// may do there, nothing ticked to begin with. It can't be changed after;
// a bot that should do something else gets a new token.
export function NewBotTokenModal({
  bot,
  spaceName,
  spaceId: initialSpaceId,
  onClose,
  onCreated,
}: {
  bot: Bot;
  spaceName: (id: string) => string | undefined;
  // The space it opens on; the bot's first one when not given.
  spaceId?: string;
  onClose: () => void;
  onCreated: (secret: Secret) => void;
}) {
  const queryClient = useQueryClient();
  const botName = bot.displayName || bot.username;
  const spaces = bot.spaceIds.map((id) => ({
    id,
    name: spaceName(id) ?? "a space",
  }));
  const [spaceId, setSpaceId] = useState(
    initialSpaceId && bot.spaceIds.includes(initialSpaceId)
      ? initialSpaceId
      : (bot.spaceIds[0] ?? ""),
  );
  const [name, setName] = useState("");
  const [keys, setKeys] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const form = useFieldErrors(["name", "spaceId", "permissions"]);
  const formId = useId();
  const ready = name.trim() !== "" && spaceId !== "" && keys.length > 0;

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    form.begin();
    try {
      const permissions = botPermissionsFor(keys);
      const res = await integrationsClient.createBotToken({
        botUserId: bot.id,
        name: name.trim(),
        spaceId,
        permissions,
      });
      await queryClient.invalidateQueries({ queryKey: ["bots"] });
      onCreated({
        kind: "token",
        name: res.token?.name ?? name.trim(),
        secret: res.secret,
        botName,
        spaceName: spaceName(spaceId) ?? "its space",
        may: botMayText(res.token?.permissions ?? permissions),
      });
    } catch (err) {
      form.fail(err);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`New token for ${botName}`}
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
        <p className="hint">
          A token works only in the space you pick, and does only what you tick.
          It can't be changed afterwards.
        </p>
        <TokenFields
          spaces={spaces}
          spaceId={spaceId}
          onSpace={setSpaceId}
          spaceHint={`Only the spaces ${botName} is in.`}
          nameLabel="Name"
          namePlaceholder="e.g. CI runner"
          name={name}
          onName={setName}
          keys={keys}
          onKeys={setKeys}
          errors={form.errors}
          autoFocusName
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
