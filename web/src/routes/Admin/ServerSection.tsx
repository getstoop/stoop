import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { instanceClient } from "../../api/clients";
import { useInstanceStatus } from "../../api/queries";
import { Select } from "../../components/Select";
import { SettingRow } from "../../components/SettingRow";
import {
  RegistrationPolicy,
  SpaceCreationPolicy,
} from "../../gen/stoop/instance/v1/instance_pb";
import { useFieldErrors } from "../../hooks/useFieldErrors";

const POLICIES: { value: RegistrationPolicy; label: string; hint: string }[] = [
  {
    value: RegistrationPolicy.INVITE,
    label: "Invite only",
    hint: "New accounts need a space invite code. Recommended.",
  },
  {
    value: RegistrationPolicy.OPEN,
    label: "Open",
    hint: "Anyone who can reach this server can create an account.",
  },
  {
    value: RegistrationPolicy.CLOSED,
    label: "Closed",
    hint: "Only server admins can create accounts.",
  },
];

const SPACE_CREATION: {
  value: SpaceCreationPolicy;
  label: string;
  hint: string;
}[] = [
  {
    value: SpaceCreationPolicy.ADMINS,
    label: "Server admins only",
    hint: "Members join spaces by invite; admins create them.",
  },
  {
    value: SpaceCreationPolicy.SPACE_ADMINS,
    label: "Server and space admins",
    hint: "Admins of any space can create new ones.",
  },
];

// The Access group: who can create an account, who can create spaces.
// One form, one Save: a select that applied the moment it changed would
// let a stray click flip a policy. The server's name, icon and
// description are IdentitySection, with a Save of its own.
export function ServerSection() {
  const queryClient = useQueryClient();
  const { data: status } = useInstanceStatus();
  const [policyDraft, setPolicyDraft] = useState<RegistrationPolicy | null>(
    null,
  );
  const [spaceDraft, setSpaceDraft] = useState<SpaceCreationPolicy | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const form = useFieldErrors(["registrationPolicy", "spaceCreation"]);

  const shownPolicy =
    policyDraft ?? status?.registrationPolicy ?? RegistrationPolicy.INVITE;
  const shownSpace =
    spaceDraft ?? status?.spaceCreation ?? SpaceCreationPolicy.ADMINS;
  const changed =
    (policyDraft !== null && policyDraft !== status?.registrationPolicy) ||
    (spaceDraft !== null && spaceDraft !== status?.spaceCreation);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    form.begin();
    setBusy(true);
    setSaved(false);
    try {
      await instanceClient.updateSettings({
        ...(policyDraft !== null && { registrationPolicy: policyDraft }),
        ...(spaceDraft !== null && { spaceCreation: spaceDraft }),
      });
      setPolicyDraft(null);
      setSpaceDraft(null);
      await queryClient.invalidateQueries({ queryKey: ["instance-status"] });
      setSaved(true);
    } catch (err) {
      form.fail(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card" ref={form.formRef} onSubmit={save}>
      <h3>Access</h3>
      <SettingRow
        id="registration-policy"
        title="Who can create an account"
        description={POLICIES.find((p) => p.value === shownPolicy)?.hint}
        error={form.errors.registrationPolicy}
      >
        <Select
          id="registration-policy"
          name="registration-policy"
          value={shownPolicy}
          disabled={busy || !status}
          onChange={(e) =>
            setPolicyDraft(Number(e.target.value) as RegistrationPolicy)
          }
        >
          {POLICIES.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </Select>
      </SettingRow>
      <SettingRow
        id="space-creation"
        title="Who can create spaces"
        description={SPACE_CREATION.find((p) => p.value === shownSpace)?.hint}
        error={form.errors.spaceCreation}
      >
        <Select
          id="space-creation"
          name="space-creation"
          value={shownSpace}
          disabled={busy || !status}
          onChange={(e) =>
            setSpaceDraft(Number(e.target.value) as SpaceCreationPolicy)
          }
        >
          {SPACE_CREATION.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </Select>
      </SettingRow>
      {form.formError && (
        <p className="error" role="alert">
          {form.formError}
        </p>
      )}
      <div className="setting-actions">
        <button type="submit" className="primary" disabled={busy || !changed}>
          Save changes
        </button>
        {saved && !changed && <span className="hint">Saved.</span>}
      </div>
    </form>
  );
}
