import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { instanceClient } from "../../api/clients";
import { errorText } from "../../api/errors";
import {
  CONTACT_INVALID,
  CONTACT_NOT_REMOVED,
  CONTACT_PLACEHOLDER,
} from "../../api/instanceContact";
import { instanceContactQuery, useInstanceContact } from "../../api/queries";
import { Field } from "../../components/Field";
import { useFieldErrors } from "../../hooks/useFieldErrors";
import { WizardActions } from "./WizardActions";

// How members reach whoever runs the server. Continue saves it; there is
// no leaving it for later, since nobody new can join without one. A
// contact the server already has (a resumed setup) fills the field.
export function ContactStep({
  onDone,
  onBack,
}: {
  onDone: () => void;
  onBack?: () => void;
}) {
  const queryClient = useQueryClient();
  const { data: saved, isLoading, error, refetch } = useInstanceContact();
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const form = useFieldErrors(["instanceContact"]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    form.begin();
    const contact = (draft ?? saved ?? "").trim();
    if (contact === "") {
      form.set(
        "instanceContact",
        saved ? CONTACT_NOT_REMOVED : CONTACT_INVALID,
      );
      return;
    }
    if (contact === saved) return onDone();
    setBusy(true);
    try {
      await instanceClient.updateSettings({ instanceContact: contact });
      // A read still out would land after this and put the old one back.
      await queryClient.cancelQueries({
        queryKey: instanceContactQuery.queryKey,
      });
      queryClient.setQueryData(instanceContactQuery.queryKey, contact);
      onDone();
    } catch (err) {
      form.fail(err);
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) return <p className="muted">Loading…</p>;
  // No form: one built on an empty field could save over the server's.
  if (saved === undefined) {
    return (
      <div className="setup-step">
        <p className="error front-door-error" role="alert">
          Could not read the contact{error ? `: ${errorText(error)}` : "."}
        </p>
        <WizardActions
          label="Try again"
          onBack={onBack}
          onNext={() => void refetch()}
        />
      </div>
    );
  }

  return (
    <form
      className="setup-step"
      ref={form.formRef}
      onSubmit={submit}
      noValidate
    >
      <h2 className="front-door-heading">How can members reach you?</h2>
      <p className="hint">
        A link to a form, or an email address. Members see it once they have
        signed in. Nobody new can join until it is set.
      </p>
      <Field label="Contact" error={form.errors.instanceContact}>
        <input
          value={draft ?? saved ?? ""}
          placeholder={CONTACT_PLACEHOLDER}
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          onChange={(e) => setDraft(e.target.value)}
        />
      </Field>
      {/* No Back while it saves: the answer would walk on from wherever
          Back had gone. */}
      <WizardActions
        label="Continue"
        busy={busy}
        onBack={busy ? undefined : onBack}
      />
    </form>
  );
}
