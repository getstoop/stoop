import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { instanceClient } from "../../api/clients";
import { instanceStatusQuery, useInstanceStatus } from "../../api/queries";
import { controlAttrs } from "../../components/fieldControl";
import { SettingRow } from "../../components/SettingRow";
import { useFieldErrors } from "../../hooks/useFieldErrors";
import { ServerIconSetting } from "./ServerIconSetting";
import {
  descriptionLength,
  identitySave,
  MAX_DESCRIPTION_LENGTH,
  MAX_NAME_LENGTH,
  oneLine,
} from "./serverIdentity";

const COUNT_ID = "instance-description-count";

// The Identity group: what this server shows of itself. The icon applies
// as it uploads; the name and the description wait for this card's Save.
export function IdentitySection() {
  const queryClient = useQueryClient();
  const { data: status } = useInstanceStatus();
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [descriptionDraft, setDescriptionDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const form = useFieldErrors(["instanceName", "instanceDescription"]);

  const shownName = nameDraft ?? status?.instanceName ?? "";
  const shownDescription =
    descriptionDraft ?? status?.instanceDescription ?? "";
  const descriptionCount = descriptionLength(shownDescription);
  const changed =
    (nameDraft !== null && nameDraft.trim() !== status?.instanceName) ||
    (descriptionDraft !== null &&
      oneLine(descriptionDraft) !== status?.instanceDescription);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    form.begin();
    const result = identitySave(nameDraft, descriptionDraft);
    if ("field" in result) {
      form.set(result.field, result.message);
      return;
    }
    setBusy(true);
    setSaved(false);
    try {
      await instanceClient.updateSettings(result.request);
      setNameDraft(null);
      setDescriptionDraft(null);
      await queryClient.invalidateQueries({
        queryKey: instanceStatusQuery.queryKey,
      });
      setSaved(true);
    } catch (err) {
      form.fail(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card" ref={form.formRef} onSubmit={save}>
      <h3>Identity</h3>
      <ServerIconSetting />
      <SettingRow
        id="instance-name"
        className="ruled"
        title="Server name"
        description="Shown with the icon, and in the email this server sends."
        error={form.errors.instanceName}
      >
        <input
          id="instance-name"
          value={shownName}
          maxLength={MAX_NAME_LENGTH}
          disabled={busy || !status}
          onChange={(e) => setNameDraft(e.target.value)}
        />
      </SettingRow>
      <SettingRow
        id="instance-description"
        title="Description"
        description="A line or two on what this server is for. People see it when they add the server to an app and when they sign in, so they know it is the right one. Optional."
        error={form.errors.instanceDescription}
      >
        {(control) => (
          <div className="description-field">
            {/* No maxLength: it counts UTF-16 units, the server the
                characters of the one line it keeps, so Save does the
                refusing. The count is read with the field's description,
                on focus, rather than announced as it changes. */}
            <textarea
              {...controlAttrs(control)}
              aria-describedby={`${control.describedBy} ${COUNT_ID}`}
              rows={3}
              value={shownDescription}
              disabled={busy || !status}
              onChange={(e) => setDescriptionDraft(e.target.value)}
            />
            <span
              id={COUNT_ID}
              className={`description-count small ${
                descriptionCount >= MAX_DESCRIPTION_LENGTH ? "full" : ""
              }`}
            >
              {descriptionCount} / {MAX_DESCRIPTION_LENGTH}
            </span>
          </div>
        )}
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
