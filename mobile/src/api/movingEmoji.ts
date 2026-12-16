import { emojiImages } from "../../modules/stoop-rich-text";
import { emojiImageFailed, emojiImagesGeneration, fetchEmojiImage, loadEmojiImage } from "./emojiImages";
import { fileUrl } from "./files";

// The GIFs of animated custom emoji, for the native view that draws a
// message's words: each comes after its still, which shows until the GIF
// can play and stays if it won't load. The module holds a GIF only while
// something shows it, so it is asked whether it still has one; one it let
// go comes back from expo-image's disk cache.

const AT_ONCE = 3;

// The addresses being loaded, each with the sign-outs there had been
// (emojiImagesGeneration): one a sign-out will throw away is asked for
// again. Then those waiting their turn.
const loading = new Map<string, number>();
const waiting: (() => void)[] = [];
let running = 0;

async function turn() {
  if (running === AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve));
  else running++;
}

function done() {
  const next = waiting.shift();
  if (next) next();
  else running--;
}

// One that fails is asked for again as a failed still is: when the emoji
// list next loads, and by the next paragraph that shows it.
export async function loadMovingEmoji(
  serverId: string,
  origin: string,
  emoji: { fileId: string; stillFileId: string },
): Promise<void> {
  const uri = fileUrl(origin, emoji.fileId);
  const mine = emojiImagesGeneration();
  if (!emojiImages || loading.get(uri) === mine) return;
  loading.set(uri, mine);
  try {
    if (await emojiImages.hasMoving(uri)) return;
    await loadEmojiImage(serverId, origin, emoji.stillFileId);
    if (emojiImageFailed(fileUrl(origin, emoji.stillFileId))) return;
    await turn();
    try {
      const image = await fetchEmojiImage(serverId, uri);
      // One that lands after sign-out isn't kept.
      if (mine === emojiImagesGeneration()) await emojiImages.keepMoving(uri, image);
    } finally {
      done();
    }
  } catch {
    // Its still stays.
  } finally {
    if (loading.get(uri) === mine) loading.delete(uri);
  }
}
