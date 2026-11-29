import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  clipSeconds,
  clipTimes,
  knownSeconds,
  speedLabel,
  speedWords,
} from "../../core/clipPlayer";
import {
  claimPlayback,
  cycleClipSpeed,
  releasePlayback,
  useClipPlaybackStore,
} from "../../stores/clipPlayback";
import { PauseIcon, PlayIcon } from "../Icons";
import { ClipSeek } from "./ClipSeek";

// A voice clip's player: play or pause, the bars to seek on, elapsed and
// total, and the speed. It drives a hidden audio element that fetches
// only the header until played. One plays at a time and all share a
// speed (stores/clipPlayback.ts). The timeline's sent clip and the
// composer's pending one both draw this. Clicks end here: where the
// player sits inside something that is itself pressed (a search result),
// playing a clip is not pressing that. Keys are left to travel on: the
// window's listeners (push to talk, shortcuts) need them, and a key that
// presses a control arrives as a click.
export function ClipPlayer({
  src,
  durationMs,
  waveform,
  onError,
  children,
}: {
  src: string | undefined;
  // 0 when unknown: the length then comes from the file once loaded.
  durationMs: number;
  // Empty for a clip with no bars: a plain track is drawn.
  waveform: Uint8Array;
  // The browser cannot play the file.
  onError?: () => void;
  // Drawn after the speed: a sent clip's download.
  children?: ReactNode;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [loadedSeconds, setLoadedSeconds] = useState(0);
  const speed = useClipPlaybackStore((state) => state.speed);
  const total = clipSeconds(durationMs, loadedSeconds);

  useEffect(() => {
    if (audio.current) audio.current.playbackRate = speed;
  }, [speed]);

  // An element taken off the page would play on.
  useEffect(() => {
    const player = audio.current;
    return () => {
      player?.pause();
      if (player) releasePlayback(player);
    };
  }, []);

  const toggle = () => {
    const player = audio.current;
    if (!player) return;
    if (!player.paused) {
      player.pause();
      return;
    }
    // A load resets the element's rate.
    player.playbackRate = speed;
    player.play().catch(() => setPlaying(false));
  };

  const seek = (seconds: number) => {
    const player = audio.current;
    if (!player) return;
    const end = knownSeconds(player.duration) || total;
    const to = Math.min(end, Math.max(0, seconds));
    player.currentTime = to;
    setCurrent(to);
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: nothing is pressed here; it keeps the controls' clicks from whatever holds the player
    // biome-ignore lint/a11y/useKeyWithClickEvents: as above; the controls inside take the keys
    <span className="clip-player" onClick={(event) => event.stopPropagation()}>
      <button
        type="button"
        className="icon-button clip-player-play"
        onClick={toggle}
        aria-label={playing ? "Pause voice clip" : "Play voice clip"}
      >
        {playing ? <PauseIcon /> : <PlayIcon />}
      </button>
      {/* biome-ignore lint/a11y/useMediaCaption: a member's own recording; there is no caption track to offer */}
      <audio
        ref={audio}
        src={src}
        preload="metadata"
        onLoadedMetadata={(event) =>
          setLoadedSeconds(knownSeconds(event.currentTarget.duration))
        }
        onDurationChange={(event) =>
          setLoadedSeconds(knownSeconds(event.currentTarget.duration))
        }
        onTimeUpdate={(event) => setCurrent(event.currentTarget.currentTime)}
        onPlay={(event) => {
          claimPlayback(event.currentTarget);
          setPlaying(true);
        }}
        onPause={(event) => {
          releasePlayback(event.currentTarget);
          setPlaying(false);
        }}
        onEnded={(event) => {
          releasePlayback(event.currentTarget);
          setPlaying(false);
          // Back to the start, ready to play again.
          event.currentTarget.currentTime = 0;
          setCurrent(0);
        }}
        onError={() => {
          setPlaying(false);
          onError?.();
        }}
      />
      <ClipSeek
        waveform={waveform}
        current={current}
        total={total}
        onSeek={seek}
      />
      <span className="clip-player-time">{clipTimes(current, total)}</span>
      <button
        type="button"
        className="chip clip-player-speed"
        onClick={cycleClipSpeed}
        aria-label={speedWords(speed)}
        title="Playback speed"
      >
        {speedLabel(speed)}
      </button>
      {children}
    </span>
  );
}
