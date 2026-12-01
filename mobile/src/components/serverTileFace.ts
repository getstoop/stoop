// What a server's tile (ServerTile.tsx) draws:
// - "letter": the first letter of its name alone. The server has no
//   icon, or the icon it named won't load.
// - "loading": the letter, with the icon asked for over it.
// - "icon": the icon alone, once it has loaded.
// `drawn` and `failed` are the ids of the icons that last loaded and
// last failed, so a new icon gets its own chance and shows the letter
// while it arrives.
export type TileFace = "letter" | "loading" | "icon";

export function tileFace(iconFileId: string | undefined, drawn: string, failed: string): TileFace {
  if (!iconFileId || failed === iconFileId) return "letter";
  return drawn === iconFileId ? "icon" : "loading";
}

// "maple street" → "M".
export function tileLetter(name: string): string {
  return name.trim().charAt(0).toUpperCase();
}
