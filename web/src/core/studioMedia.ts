// Only the validated room snapshot may select a resource. The untrusted
// frame supplies geometry, never a URL, command or playback permission.
export type Asset = {
  source: string;
  kind: "video" | "audio";
  title: string;
  seconds: number;
};
export type Cue = {
  source: string;
  position: number;
  startedAt: number | null;
  end?: number;
};
export type Player = {
  cue: Cue;
  kind: Asset["kind"] | "youtube";
  resource: string;
};

export function resolvePlayer(
  raw: unknown,
  caps: string[],
  assets: Asset[],
): Player | undefined {
  if (
    !caps.includes("media") ||
    !caps.includes("timeline") ||
    !raw ||
    typeof raw !== "object"
  )
    return;
  const cue = raw as Cue;
  const { source, position, startedAt, end } = cue;
  if (
    typeof source !== "string" ||
    !Number.isFinite(position) ||
    position < 0 ||
    (startedAt !== null &&
      (!Number.isSafeInteger(startedAt) ||
        startedAt < 1e12 ||
        startedAt > 9999999999999))
  )
    return;
  const asset = assets.find((a) => a.source === source);
  const limit = asset?.seconds ?? 86400;
  if (
    (end !== undefined &&
      end !== null &&
      (!Number.isFinite(end) || end <= 0 || end > limit)) ||
    position > (end ?? limit)
  )
    return;
  if (asset && /^[a-z0-9_-]+$/.test(source))
    return {
      cue: { ...cue, end: end ?? limit },
      kind: asset.kind,
      resource:
        "/studio-media/" + source + (asset.kind === "video" ? ".mp4" : ".mp3"),
    };
  if (caps.includes("youtube") && /^youtube:[A-Za-z0-9_-]{11}$/.test(source)) {
    return { cue, kind: "youtube", resource: source.slice(8) };
  }
}

export function playback(cue: Cue, now: number, duration?: number) {
  const end = Math.min(
    cue.end ?? 86400,
    duration && Number.isFinite(duration) && duration > 0 ? duration : Infinity,
  );
  const elapsed =
    cue.startedAt === null ? 0 : Math.max(0, (now - cue.startedAt) / 1000);
  const at = Math.min(cue.position + elapsed, end);
  return {
    at,
    playing: cue.startedAt !== null && now >= cue.startedAt && at < end,
  };
}

export function playerBox(box: unknown, w: number, h: number) {
  if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite))
    return;
  const [x, y, width, height] = box;
  const left = Math.max(0, x),
    top = Math.max(0, y);
  const right = Math.min(w, x + width),
    bottom = Math.min(h, y + height);
  if (right - left < 1 || bottom - top < 1) return;
  return { left, top, width: right - left, height: bottom - top };
}
export type Box = NonNullable<ReturnType<typeof playerBox>>;

// Only a rejected dispatch may be retried. A new program, source, seek or
// playback transition invalidates gestures made on the previous timeline.
type Client = {
  capabilities?: string[];
  version: string;
  state: Record<string, unknown>;
};
export function samePlayback(previous?: Client, latest?: Client) {
  if (
    !previous?.capabilities?.includes("media") ||
    !latest ||
    previous.version !== latest.version
  )
    return false;
  const before = previous.state.media as Cue | undefined;
  const after = latest.state.media as Cue | undefined;
  return (
    !!before &&
    !!after &&
    before.source === after.source &&
    before.position === after.position &&
    before.startedAt === after.startedAt &&
    before.end === after.end
  );
}
