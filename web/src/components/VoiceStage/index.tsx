import { useLayoutEffect, useRef, useState } from "react";
import { useMembers } from "../../api/queries";
import { joinVoice } from "../../api/voice";
import { useShortcut } from "../../hooks/useShortcut";
import { useSpeaking } from "../../hooks/useSpeaking";
import { useTileFlip } from "../../hooks/useTileFlip";
import {
  participantsIn,
  trackKey,
  useVoiceStore,
  type VideoTrackRef,
  type VoiceStatus,
} from "../../stores/voice";
import { Avatar } from "../Avatar";
import { fitTiles } from "./fitTiles";
import { StageBar } from "./StageBar";
import { TileName } from "./TileName";
import { useStageResize } from "./useStageResize";
import { VideoTile } from "./VideoTile";

// A voice room's stage, on its page whether we are in the room or not,
// filling the pane (the chat is in the side panel) or, on a phone, above
// the chat. What it shows follows our connection to the room:
//
// - not joined: who is in it, as avatar tiles from Stoop's own roster
//   (the voice store's participants, from the realtime socket) with the
//   marks it carries, dimmed under the bar with Join voice floating in
//   the middle of the stage (or under "Nobody's here yet").
//   Never video, a screen or a speaking ring: nothing here touches
//   LiveKit until Join is pressed, and nobody watches a room without
//   being in it.
// - connecting: the same stage, with "Connecting…" in Join's place,
//   until the call is up and its tiles take the roster's place.
// - failed: why, and a way to try again.
// - connected: a spotlight (the newest screen share, or whatever tile
//   was clicked) and a strip of tiles — cameras, or avatars with the
//   speaking ring. Video comes from the voice store's track registry;
//   each tile attaches its track to a <video> and the SFU sends only the
//   layer that size needs.

export function VoiceStage({
  spaceId,
  channelId,
  fill,
  chatHidden,
  onToggleChat,
}: {
  spaceId: string;
  channelId: string;
  // Nothing under the stage: it takes the whole pane.
  fill: boolean;
  chatHidden: boolean;
  onToggleChat: () => void;
}) {
  const all = useVoiceStore((s) => s.participants);
  // The stage stays put through a failed join: the error belongs here,
  // not in a pane that vanishes out from under it.
  const status = useVoiceStore((s) =>
    s.connection?.channelId === channelId ? s.connection.status : null,
  );
  const joinError = useVoiceStore((s) =>
    s.connection?.channelId === channelId ? s.connection.error : undefined,
  );
  const joined = status !== null;
  const live = status === "connected";
  // Video and speaking come from the call, so only once we are in this
  // room's; before that the registry is empty, or another room's.
  const allTracks = useVoiceStore((s) => s.tracks);
  const tracks = live ? allTracks : NO_TRACKS;
  const speaking = useSpeaking();
  const { data: members } = useMembers(spaceId);
  const [pinned, setPinned] = useState<string | null>(null);
  const ref = useRef<HTMLElement>(null);
  const tilesRef = useRef<HTMLDivElement>(null);
  const { height, onPointerDown, onKeyDown, reset } = useStageResize(ref);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);

  const participants = participantsIn(all, channelId);
  const nameOf = (id: string) => {
    const m = members?.find((x) => x.userId === id);
    return m?.displayName || m?.username || "…";
  };
  const mutedIds = new Set(
    participants.filter((p) => p.muted).map((p) => p.userId),
  );
  const list = Object.values(tracks).sort((a, b) => a.order - b.order);
  const shares = list.filter((t) => t.source === "screen");
  const spotlightKey =
    pinned && tracks[pinned] ? pinned : (shares.at(-1)?.key ?? null);
  const spotlight = spotlightKey ? tracks[spotlightKey] : null;

  // Tiles: every participant once (camera or avatar), plus any share
  // that isn't in the spotlight.
  const tiles: { key: string; node: React.ReactNode }[] = [];
  for (const p of participants) {
    const cam = tracks[trackKey(p.userId, "camera")];
    const isSpeaking = live && speaking.has(p.userId);
    if (cam && cam.key !== spotlightKey) {
      tiles.push({
        key: cam.key,
        node: (
          <VideoTile
            t={cam}
            name={nameOf(p.userId)}
            muted={mutedIds.has(p.userId)}
            speaking={isSpeaking}
            onClick={() => setPinned(cam.key)}
          />
        ),
      });
    } else if (!cam) {
      tiles.push({
        key: p.userId,
        node: (
          <div className={`stage-tile avatar ${isSpeaking ? "speaking" : ""}`}>
            <Avatar
              name={nameOf(p.userId)}
              fileId={members?.find((m) => m.userId === p.userId)?.avatarFileId}
              size="large"
            />
            <TileName
              name={nameOf(p.userId)}
              muted={mutedIds.has(p.userId)}
              marks={live ? undefined : p}
            />
          </div>
        ),
      });
    }
  }
  for (const t of shares) {
    if (t.key === spotlightKey) continue;
    tiles.push({
      key: t.key,
      node: (
        <VideoTile
          t={t}
          name={`${nameOf(t.participantId)} · screen`}
          muted={mutedIds.has(t.participantId)}
          speaking={false}
          onClick={() => setPinned(t.key)}
        />
      ),
    });
  }

  // Size the tiles to the strip. Only the strip's own box is tracked in
  // state — it does not depend on the head count — and the width is
  // derived below during render, so a join lays out once at its final
  // size instead of rendering at the old width and being corrected.
  const tileCount = tiles.length;
  const tilesOnly = !spotlight;
  // Not joined, the roster is the stage, and an empty room says so.
  // Joining looks like not joined until the call is up: the roster stays
  // on stage, so the call's tiles swap in where it was.
  const preJoin = status === null || status === "connecting";
  const empty = preJoin && tileCount === 0;
  const strip = live || (preJoin && !empty);
  useLayoutEffect(() => {
    const el = tilesRef.current;
    if (!el || !strip || !tilesOnly) {
      setBox(null);
      return;
    }
    const ro = new ResizeObserver(([entry]) => {
      // fitTiles counts the strip's own padding as its outer gaps, so it
      // wants the border box: contentRect has that padding taken off
      // already, and every tile would come out a gap short.
      const size = entry.borderBoxSize?.[0];
      if (size) {
        setBox({ w: size.inlineSize, h: size.blockSize });
        return;
      }
      const r = el.getBoundingClientRect();
      setBox({ w: r.width, h: r.height });
    });
    // Measure once up front so the first render already has a size and
    // the tiles never paint at the stylesheet's fallback width.
    const first = el.getBoundingClientRect();
    setBox({ w: first.width, h: first.height });
    ro.observe(el);
    return () => ro.disconnect();
  }, [strip, tilesOnly]);

  const tileWidth =
    tilesOnly && box && tileCount ? fitTiles(box.w, box.h, tileCount) : null;

  // Who is on stage, and in what arrangement: the two things the tile
  // animation gates on.
  const keys = tiles.map((t) => t.key).join(" ");
  useTileFlip(tilesRef, keys, tilesOnly ? "grid" : "strip", tileWidth);

  const fullscreen = () => {
    const el = ref.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen();
    else el.requestFullscreen?.();
  };
  useShortcut("stageFullscreen", fullscreen);

  return (
    <section
      ref={ref}
      className={`voice-stage ${fill ? "no-chat" : ""} ${stageState(status, !!spotlight, empty)}`}
      data-channel-id={channelId}
      // Filling the pane, the dragged height steps aside and comes back
      // when the chat under it does.
      // off-scale: the dragged height is the flex basis too
      style={height && !fill ? { height, flexBasis: height } : undefined}
    >
      {status === "error" && (
        <div className="stage-status error" role="alert">
          <strong>Couldn't join voice</strong>
          <span>{joinError}</span>
          <button
            type="button"
            className="chip"
            onClick={() => joinVoice(spaceId, channelId)}
          >
            Try again
          </button>
        </div>
      )}
      {spotlight && (
        <div className="stage-spotlight">
          <VideoTile
            t={spotlight}
            name={
              spotlight.source === "screen"
                ? `${nameOf(spotlight.participantId)} · screen`
                : nameOf(spotlight.participantId)
            }
            muted={mutedIds.has(spotlight.participantId)}
            // The ring says who is talking, so it belongs to the person
            // not to the screen they are showing.
            speaking={
              spotlight.source !== "screen" &&
              speaking.has(spotlight.participantId)
            }
            onClick={() => setPinned(null)}
            large
          />
        </div>
      )}
      {empty && <p className="stage-status">Nobody's here yet</p>}
      {strip && (
        <div
          ref={tilesRef}
          className="stage-tiles"
          style={
            tilesOnly && tileWidth
              ? ({ "--tile-width": `${tileWidth}px` } as React.CSSProperties)
              : undefined
          }
        >
          {tiles.map((t) => (
            <div key={t.key} data-tile-key={t.key}>
              {t.node}
            </div>
          ))}
        </div>
      )}
      <StageBar
        spaceId={spaceId}
        channelId={channelId}
        stageRef={ref}
        joined={joined && status !== "connecting"}
        connecting={status === "connecting"}
        onJoin={() => joinVoice(spaceId, channelId)}
        chatHidden={chatHidden}
        onToggleChat={onToggleChat}
        onFullscreen={fullscreen}
      />
      {/* Nothing below to resize against while the stage fills the pane. */}
      {!fill && (
        <button
          type="button"
          className="stage-resizer"
          aria-label="Resize the video area (drag, or arrow keys; Home resets)"
          title="Drag to resize · double-click to reset"
          onPointerDown={onPointerDown}
          onDoubleClick={reset}
          onKeyDown={onKeyDown}
        />
      )}
    </section>
  );
}

const NO_TRACKS: Record<string, VideoTrackRef> = {};

// The stage's state as a class: what the layout and specs key on.
function stageState(
  status: VoiceStatus | null,
  spotlight: boolean,
  empty: boolean,
): string {
  if (status === "connected") return spotlight ? "" : "tiles-only";
  if (status === "error") return status;
  // Not joined, or joining: the roster's stage, dimmed under the bar.
  const base = empty ? "not-joined empty" : "not-joined tiles-only";
  return status === "connecting" ? `${base} connecting` : base;
}
