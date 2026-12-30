import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { chatClient } from "../../../api/clients";
import { inviteLink } from "../../../api/invites";
import { useInstanceStatus } from "../../../api/queries";
import { Checkbox } from "../../../components/Checkbox";
import { Field } from "../../../components/Field";
import { AlertIcon } from "../../../components/Icons";
import { Input } from "../../../components/Input";
import { Modal } from "../../../components/Modal";
import { NumberInput } from "../../../components/NumberInput";
import { Select } from "../../../components/Select";
import {
  EXPIRY_OPTIONS,
  type InviteForm,
  inviteCaution,
  inviteHint,
  inviteSettings,
  LABEL_HINT,
  LABEL_PLACEHOLDER,
  MAX_INVITE_LABEL,
  NEW_INVITE,
  USES_REFUSAL,
} from "../../../core/inviteForm";
import type { Space } from "../../../gen/stoop/chat/v1/space_pb";
import { useFieldErrors } from "../../../hooks/useFieldErrors";

// New invite, from Space settings → Invites. Every field is in view
// before the invite exists: making one is a choice someone looked at.
// It starts as an invite for one person; any number of uses is a box to
// tick, which puts the number aside without losing it. An invite left
// open-ended, by that box or by never expiring, says so before it is made
// (core/inviteForm, the phone's sheet's rules too).
// Once made, its link is on the clipboard and in the table.
export function NewInviteModal({
  space,
  onClose,
}: {
  space: Space;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { data: instanceStatus } = useInstanceStatus();
  const formId = useId();
  const [fields, setFields] = useState<InviteForm>(NEW_INVITE);
  const change = (changed: Partial<InviteForm>) =>
    setFields((now) => ({ ...now, ...changed }));
  const [busy, setBusy] = useState(false);
  const form = useFieldErrors(["label", "expiresIn", "maxUses"]);
  const caution = inviteCaution(fields);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    form.begin();
    const settings = inviteSettings(fields);
    if (!settings) {
      form.set("maxUses", USES_REFUSAL);
      return;
    }
    setBusy(true);
    try {
      const res = await chatClient.createInvite({
        spaceId: space.id,
        ...settings,
      });
      // The link is what gets shared, so it is what Create puts on the
      // clipboard, as soon as the server answers: a browser ties the
      // clipboard to the click, and the refetch below would outlast it.
      // The row's Copy link is there if this can't be.
      if (res.invite) {
        try {
          await navigator.clipboard.writeText(
            inviteLink(res.invite.code, space.name, instanceStatus?.publicUrl),
          );
        } catch {
          // No clipboard (plain HTTP on a LAN) or a refused write: the
          // invite exists either way, and its row has Copy link.
        }
      }
      await queryClient.invalidateQueries({ queryKey: ["invites", space.id] });
      onClose();
    } catch (err) {
      form.fail(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="New invite"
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
            disabled={busy}
          >
            Create invite
          </button>
        </>
      }
    >
      <form
        id={formId}
        className="modal-form"
        ref={form.formRef}
        onSubmit={create}
      >
        <Field
          label="Label (optional)"
          hint={LABEL_HINT}
          counter={`${fields.label.length}/${MAX_INVITE_LABEL}`}
          error={form.errors.label}
        >
          <Input
            value={fields.label}
            maxLength={MAX_INVITE_LABEL}
            placeholder={LABEL_PLACEHOLDER}
            onChange={(e) => change({ label: e.target.value })}
          />
        </Field>
        <div className="invite-fields">
          <Field label="Expires after" error={form.errors.expiresIn}>
            <Select
              value={fields.expiry}
              onChange={(e) => change({ expiry: Number(e.target.value) })}
            >
              {EXPIRY_OPTIONS.map((o) => (
                <option key={o.seconds} value={o.seconds}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="Max uses"
            counter={
              <label className="toggle-row">
                <Checkbox
                  checked={fields.unlimited}
                  onChange={(e) => {
                    // What was said of the number no longer holds.
                    form.begin();
                    change({ unlimited: e.target.checked });
                  }}
                />
                <span>Unlimited uses</span>
              </label>
            }
            error={form.errors.maxUses}
          >
            <NumberInput
              min={1}
              step={1}
              disabled={fields.unlimited}
              value={fields.maxUses}
              onChange={(e) => change({ maxUses: e.target.value })}
            />
          </Field>
        </div>
        {/* Rendered as it applies, so a screen reader says it. */}
        {caution && (
          <p className="callout warn invite-caution" role="status">
            <AlertIcon />
            <span>{caution}</span>
          </p>
        )}
        <p className="hint">{inviteHint(space.name)}</p>
        {form.formError && (
          <p className="error" role="alert">
            {form.formError}
          </p>
        )}
      </form>
    </Modal>
  );
}
