import { GB } from "./bytes";

const MB = 1024 * 1024;

export type StorageSave =
  | { field: "storageQuotaBytes" | "maxUploadBytes"; error: string }
  | { request: { storageQuotaBytes: bigint; maxUploadBytes?: bigint } };

// What saving the Storage tab's two limits sends, or the field at fault.
// The size per file goes only when its field was edited (editedMb is
// null otherwise): the field shows the cap in force, which is the
// server's default until the operator sets one, and sending that back
// with a change to the storage limit would store the default as their
// choice and hold it there when the default moves.
export function storageSave(
  shownGb: string,
  editedMb: string | null,
): StorageSave {
  const gb = Number(shownGb);
  if (!Number.isFinite(gb) || gb < 0) {
    return {
      field: "storageQuotaBytes",
      error: "Enter a storage limit in GB, or 0 for no limit.",
    };
  }
  const storageQuotaBytes = BigInt(Math.round(gb * GB));
  if (editedMb === null) return { request: { storageQuotaBytes } };
  const mb = Number(editedMb);
  if (!Number.isFinite(mb) || mb <= 0) {
    return {
      field: "maxUploadBytes",
      error: "Enter a size per file in MB, more than 0.",
    };
  }
  // A per-file cap above the whole disk allowance is a limit that can
  // never be reached. The server refuses it too; this only answers
  // before the round trip.
  if (gb > 0 && mb * MB > gb * GB) {
    return {
      field: "maxUploadBytes",
      error:
        "The size per file is more than the storage limit. Raise the limit, or pick a smaller size.",
    };
  }
  return {
    request: {
      storageQuotaBytes,
      maxUploadBytes: BigInt(Math.round(mb * MB)),
    },
  };
}
