import { Image } from "expo-image";
import { emojiImages } from "../../modules/stoop-rich-text";
import { fileHeaders, fileUrl } from "./files";
import { sessionToken } from "./servers";

// Custom emoji's images for the native views that draw words
// (modules/stoop-rich-text): loaded through expo-image, whose disk cache
// sign-out clears, then kept decoded by the module under the file's
// address, one copy for every view that shows it. The server makes each
// at most 128 px a side (docs/architecture/files.md → Custom emoji), so
// it is decoded whole: one copy is sharp at every size it is drawn.

// The addresses being loaded or kept, each with its load, and those whose
// last try failed.
const asked = new Map<string, Promise<void>>();
const failed = new Set<string>();
const listeners = new Set<() => void>();
// Bumped by sign-out: what was kept is gone, and a load that lands after
// it isn't kept.
let generation = 0;
// Counts loads, so each has an address of its own.
let loads = 0;

const tell = () => {
  for (const listener of [...listeners]) listener();
};

// Told when an image fails, when a failed one comes after all, and when
// all are forgotten; one that simply comes is drawn without React.
export function subscribeEmojiImages(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const emojiImageFailed = (uri: string) => failed.has(uri);
export const emojiImagesGeneration = () => generation;

// Loads an emoji's image unless it is kept or on its way. One that failed
// is asked for again, and counts as failed until it comes. Settles when
// the load does.
export function loadEmojiImage(serverId: string, origin: string, fileId: string): Promise<void> {
  const uri = fileUrl(origin, fileId);
  const loading = asked.get(uri) ?? loadStill(serverId, uri);
  asked.set(uri, loading);
  return loading;
}

async function loadStill(serverId: string, uri: string) {
  const mine = generation;
  try {
    const image = await fetchEmojiImage(serverId, uri);
    if (mine !== generation) return;
    await emojiImages?.keep(uri, image);
    if (mine === generation && failed.delete(uri)) tell();
  } catch {
    if (mine !== generation) return;
    asked.delete(uri);
    failed.add(uri);
    tell();
  }
}

// An emoji's file through expo-image, with the session.
export async function fetchEmojiImage(serverId: string, uri: string) {
  const token = await sessionToken(serverId);
  if (!token) throw new Error("Signed out.");
  // On iOS an address that once answered with no image (a sign-in
  // wifi's page) is never asked for again while the app runs. The
  // fragment makes each load another address to it and is not sent; the
  // disk cache goes by the file's own.
  return Image.loadAsync({ uri: `${uri}#${++loads}`, cacheKey: uri, headers: fileHeaders(token) });
}

// Sign-out forgets every image with the rest of the files (downloads).
export function clearEmojiImages() {
  generation++;
  asked.clear();
  failed.clear();
  void emojiImages?.forget();
  tell();
}
