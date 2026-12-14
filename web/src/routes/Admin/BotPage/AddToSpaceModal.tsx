import { type FormEvent, useId, useState } from "react";
import { integrationsClient } from "../../../api/clients";
import { Field } from "../../../components/Field";
import { Modal } from "../../../components/Modal";
import { Select } from "../../../components/Select";
import type { Bot } from "../../../gen/stoop/integrations/v1/bot_pb";
import { useFieldErrors } from "../../../hooks/useFieldErrors";

// Puts a bot in one more space. It arrives with nothing it may do there:
// that space gets a token of its own from the bot's page.
export function AddToSpaceModal({
  bot,
  spaces,
  onClose,
  onAdded,
}: {
  bot: Bot;
  // Every space on the server; the ones it is in are left out.
  spaces: { id: string; name: string }[];
  onClose: () => void;
  onAdded: () => Promise<void>;
}) {
  const others = spaces.filter((s) => !bot.spaceIds.includes(s.id));
  const [spaceId, setSpaceId] = useState("");
  const chosen = spaceId || others[0]?.id || "";
  const [busy, setBusy] = useState(false);
  const form = useFieldErrors(["spaceId"]);
  const formId = useId();
  const name = bot.displayName || bot.username;

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!chosen) return;
    setBusy(true);
    form.begin();
    try {
      await integrationsClient.addBotToSpace({
        botUserId: bot.id,
        spaceId: chosen,
      });
      await onAdded();
      onClose();
    } catch (err) {
      form.fail(err);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Add ${name} to another space`}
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
            disabled={busy || !chosen}
          >
            Add to space
          </button>
        </>
      }
    >
      <form
        id={formId}
        ref={form.formRef}
        className="modal-body integration-form"
        onSubmit={add}
      >
        {others.length === 0 ? (
          <p className="hint">It's in every space on this server.</p>
        ) : (
          <Field
            label="Space"
            hint={`${name} can't do anything there until it has a token for it.`}
            error={form.errors.spaceId}
          >
            <Select
              name="bot-add-space"
              value={chosen}
              onChange={(e) => setSpaceId(e.target.value)}
            >
              {others.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {form.formError && (
          <p className="error" role="alert">
            {form.formError}
          </p>
        )}
      </form>
    </Modal>
  );
}
