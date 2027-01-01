import { formatBytes } from "@stoop/core/attachments";

// What the viewer's Share and Save say, in one place: the two buttons as
// a screen reader reads them, and the line at the foot that is the
// file's size until one of them has something to say.

export type ShareState = "idle" | "going" | "failed";
export type SaveState = "idle" | "going" | "saved" | "failed" | "refused";

export const shareLabel = (state: ShareState) => (state === "going" ? "Share, downloading" : "Share");
export const saveLabel = (state: SaveState) => (state === "going" ? "Save, saving" : "Save");

// What a save says as it ends.
export const SAVE_ENDED = {
  saved: "Saved",
  failed: "Couldn't save",
  refused: "Stoop can't add to your photos. Allow it in Settings.",
} as const;

export function footLine(size: number | bigint, sharing: ShareState, saving: SaveState): string {
  if (saving === "saved" || saving === "failed" || saving === "refused") return SAVE_ENDED[saving];
  if (sharing === "failed") return "Couldn't download";
  return formatBytes(size);
}
