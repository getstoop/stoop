const TILE_GAP = 8;

// Tiles-only mode: the biggest 16:9 tile that fits this many of them.
// Each candidate row count is sized by whichever axis runs out first;
// sizing by width alone and then asking whether the height happened to
// fit — what this did before — never traded a little width for an extra
// row, so a short, wide stage sat two-thirds empty.
//
// Only a width comes out of here: the strip is flex-wrap, so the row
// break is the browser's to make, and it fits as many as physically
// can. Choosing the row count here would take forcing the wrap too.
export function fitTiles(width: number, height: number, n: number): number {
  let best = 0;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const w = Math.min(
      (width - TILE_GAP * (cols + 1)) / cols,
      ((height - TILE_GAP * (rows + 1)) / rows) * (16 / 9),
    );
    if (w > best) best = w;
  }
  return Math.max(120, Math.floor(best));
}
