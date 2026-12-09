import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { instanceClient } from "../../api/clients";
import { errorText } from "../../api/errors";
import { useInstanceStatus, useInstanceUsers } from "../../api/queries";
import {
  peopleWithoutEmail,
  requireEmailConfirmBody,
  requireEmailNote,
} from "../../api/requireEmail";
import { SettingRow } from "../../components/SettingRow";
import { Switch } from "../../components/Switch";
import { confirm } from "../../stores/dialogs";

// Whether every person needs a confirmed email address to use the server.
// On the Accounts tab, after self-deletion, above the list it applies to.
// It is in force only while the server can send links, so it can't be
// turned on before then (the server refuses too).
export function RequireEmailSetting() {
  const queryClient = useQueryClient();
  const { data: status } = useInstanceStatus();
  // The list below this card loads it too; the count reads the same cache.
  const { data: users, isError: usersFailed } = useInstanceUsers(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const on = status?.requireEmail ?? false;
  const note = requireEmailNote(status);

  const set = async (next: boolean) => {
    if (next) {
      const ok = await confirm({
        title: "Require an email address?",
        body: requireEmailConfirmBody(users ? peopleWithoutEmail(users) : null),
        action: "Turn on",
      });
      if (!ok) return;
    }
    setBusy(true);
    setError(null);
    try {
      await instanceClient.updateSettings({ requireEmail: next });
      await queryClient.invalidateQueries({ queryKey: ["instance-status"] });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <SettingRow
        id="require-email"
        title="Require an email address"
        description={
          <>
            People without a confirmed address are asked for one before they can
            use the server. Server admins are never asked.
            {note && (
              <span className="require-email-note">
                <NoteText missing={note.missing} on={note.on} />
              </span>
            )}
          </>
        }
        error={error}
      >
        <Switch
          id="require-email"
          checked={on}
          disabled={
            busy ||
            !status ||
            // Turning on asks with a count: wait for the list it counts.
            (!on && (!!note || (!users && !usersFailed)))
          }
          onChange={(e) => set(e.target.checked)}
        />
      </SettingRow>
    </section>
  );
}

// Why the rule can't be turned on, or isn't in force, and where to fix it.
function NoteText({
  missing,
  on,
}: {
  missing: "email" | "public-address";
  on: boolean;
}) {
  if (missing === "email") {
    const email = (
      <Link to="/admin" search={{ tab: "email" }}>
        Email
      </Link>
    );
    return on ? (
      <>
        Not in force: this server doesn't send email. Turn it back on under{" "}
        {email}.
      </>
    ) : (
      <>This server doesn't send email yet. Set it up under {email} first.</>
    );
  }
  const hosting = (
    <Link to="/admin" search={{ tab: "hosting" }}>
      Hosting
    </Link>
  );
  return on ? (
    <>
      Not in force: this server has no public address. Set one under {hosting}.
    </>
  ) : (
    <>This server has no public address. Set one under {hosting} first.</>
  );
}
