import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { filesClient, instanceClient } from "../../api/clients";
import { errorText } from "../../api/errors";
import { capText, DEFAULT_MAX_ATTACHMENT_BYTES } from "../../api/files";
import { useInstanceStatus } from "../../api/queries";
import { NumberInput } from "../../components/NumberInput";
import { SettingRow } from "../../components/SettingRow";
import { useFieldErrors } from "../../hooks/useFieldErrors";
import { formatBytes, GB } from "./bytes";

const MB = 1024 * 1024;
// What one file may be until the operator sets their own number, which
// may be lower or higher: see "How large one file can be" in
// docs/self-hosting/storage.md.
const DEFAULT_CAP = capText(DEFAULT_MAX_ATTACHMENT_BYTES);

// The two limits on uploads, saved together: the cap on total storage
// (past it uploads are refused; nothing is deleted — that is
// CleanupSection) and the cap on one file, without which a single file
// can take the whole quota. See "Upload storage" in docs/self-hosting/storage.md.
export function StorageSection() {
  const queryClient = useQueryClient();
  const { data: status, error: statusError } = useInstanceStatus();
  const { data: usage, error: usageError } = useQuery({
    queryKey: ["storage-usage"],
    queryFn: async () => filesClient.getStorageUsage({}),
  });
  const [limitGb, setLimitGb] = useState<string | null>(null);
  const [limitMb, setLimitMb] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const form = useFieldErrors(["storageQuotaBytes", "maxUploadBytes"]);
  const shownGb =
    limitGb ?? (usage ? String(Number(usage.quotaBytes) / GB) : "");
  const shownMb =
    limitMb ?? (status ? String(Number(status.maxUploadBytes) / MB) : "");
  const changed = limitGb !== null || limitMb !== null;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const gb = Number(shownGb);
    const mb = Number(shownMb);
    form.begin();
    if (!Number.isFinite(gb) || gb < 0) {
      form.set(
        "storageQuotaBytes",
        "Enter a storage limit in GB, or 0 for no limit.",
      );
      return;
    }
    if (!Number.isFinite(mb) || mb <= 0) {
      form.set("maxUploadBytes", "Enter a size per file in MB, more than 0.");
      return;
    }
    // A per-file cap above the whole disk allowance is a limit that can
    // never be reached. The server refuses it too; this only answers
    // before the round trip.
    if (gb > 0 && mb * MB > gb * GB) {
      form.set(
        "maxUploadBytes",
        "The size per file is more than the storage limit. Raise the limit, or pick a smaller size.",
      );
      return;
    }
    setBusy(true);
    setSaved(false);
    try {
      await instanceClient.updateSettings({
        storageQuotaBytes: BigInt(Math.round(gb * GB)),
        maxUploadBytes: BigInt(Math.round(mb * MB)),
      });
      setLimitGb(null);
      setLimitMb(null);
      await queryClient.invalidateQueries({ queryKey: ["storage-usage"] });
      await queryClient.invalidateQueries({ queryKey: ["instance-status"] });
      setSaved(true);
    } catch (err) {
      form.fail(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="storage-section" ref={form.formRef} onSubmit={save}>
      <SettingRow
        id="storage-quota"
        className="storage-quota"
        error={form.errors.storageQuotaBytes}
        title="Upload storage limit"
        description={
          <>
            {usage
              ? `${formatBytes(usage.usedBytes)} in ${usage.fileCount} file${usage.fileCount === 1n ? "" : "s"}` +
                (usage.quotaBytes > 0n
                  ? ` · limit ${formatBytes(usage.quotaBytes)} · ${formatBytes(
                      usage.quotaBytes > usage.usedBytes
                        ? usage.quotaBytes - usage.usedBytes
                        : 0n,
                    )} left.`
                  : " · no limit.")
              : usageError
                ? errorText(usageError)
                : "Loading…"}{" "}
            Uploads are refused once the total passes the limit. Avatars, space
            icons and every attachment count towards it. 0 is no limit.
          </>
        }
      >
        {usage && usage.quotaBytes > 0n && (
          <StorageBar used={usage.usedBytes} limit={usage.quotaBytes} />
        )}
        <NumberInput
          unit="GB"
          id="storage-quota"
          min="0"
          step="0.5"
          value={shownGb}
          disabled={busy || !usage}
          onChange={(e) => setLimitGb(e.target.value)}
        />
      </SettingRow>
      <SettingRow
        id="max-upload"
        className="upload-limit"
        error={form.errors.maxUploadBytes}
        title="Maximum size per file"
        description={
          <>
            {status
              ? `Each file may be up to ${capText(Number(status.maxUploadBytes))}.`
              : statusError
                ? errorText(statusError)
                : "Loading…"}{" "}
            The most one attachment can be, {DEFAULT_CAP} unless you set your
            own. Larger files take more room on disk and in backups.
          </>
        }
      >
        <NumberInput
          unit="MB"
          id="max-upload"
          min="1"
          step="1"
          value={shownMb}
          disabled={busy || !status}
          onChange={(e) => setLimitMb(e.target.value)}
        />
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

// How full the disk is against the limit. A fraction needs something to
// be a fraction of, so with no limit set there is no bar at all.
function StorageBar({ used, limit }: { used: bigint; limit: bigint }) {
  const pct = Math.min(100, (Number(used) / Number(limit)) * 100);
  const state = pct >= 100 ? "full" : pct >= 80 ? "warn" : "";
  return (
    <div
      className={`storage-bar ${state}`}
      role="progressbar"
      aria-label="Upload storage used"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      aria-valuetext={`${Math.round(pct)}% of ${formatBytes(limit)} used`}
    >
      <div className="storage-bar-fill" style={{ width: `${pct}%` }} />
    </div>
  );
}
