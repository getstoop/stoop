import type { Picture } from "../../call/video";

// The rules of shared screens on a voice room's Stage: which one is
// drawn, which are behind a tile, what they are called, and how one is
// sized and moved when it is looked at full screen.

// The share drawn on top of the Stage: the newest, as web's spotlight
// picks (web/src/components/VoiceStage.tsx). The call lists its pictures
// in the order they arrived (call/video.ts).
export function shareOnTop(pictures: Picture[]): Picture | undefined {
  return pictures.findLast((picture) => picture.source === "screen");
}

// The share a press on someone's tile opens: theirs, when it is not the
// one on top, which is pressed itself. Nobody else's tile is pressed.
export function shareBehindTile(pictures: Picture[], userId: string): Picture | undefined {
  const theirs = pictures.find((picture) => picture.source === "screen" && picture.userId === userId);
  return theirs && theirs !== shareOnTop(pictures) ? theirs : undefined;
}

// What a share is called, on its plate and to a screen reader.
export function shareLabel(name: string): string {
  return `${name}'s screen`;
}

// A share's shape, width over height, while the room hasn't said.
export const SHARE_ASPECT = 16 / 9;

// How far a share zooms in full screen.
export const MAX_ZOOM = 4;

type Size = { width: number; height: number };

// A share's size at rest in a box: the whole of it, as large as fits.
export function fitted(aspect: number, box: Size): Size {
  "worklet";
  const shape = aspect > 0 ? aspect : SHARE_ASPECT;
  const width = Math.min(box.width, box.height * shape);
  return { width, height: width / shape };
}

// How far a zoomed share may be moved each way from the middle of its
// box: until its edge meets the box's, and not at all along a side that
// still fits inside.
export function panLimit(shown: Size, scale: number, box: Size): { x: number; y: number } {
  "worklet";
  return {
    x: Math.max(0, (shown.width * scale - box.width) / 2),
    y: Math.max(0, (shown.height * scale - box.height) / 2),
  };
}

export function clamp(value: number, limit: number): number {
  "worklet";
  return Math.min(limit, Math.max(-limit, value));
}

// Where a share sits after a pinch from one scale to another about a
// point (all measured from the middle of the box): the point under the
// fingers stays under them.
export function zoomAbout(
  from: { scale: number; x: number; y: number },
  focal: { x: number; y: number },
  scale: number,
): { x: number; y: number } {
  "worklet";
  const ratio = scale / from.scale;
  return { x: focal.x - ratio * (focal.x - from.x), y: focal.y - ratio * (focal.y - from.y) };
}
