import { useEffect, useEffectEvent, useRef, useState } from "react";
import { type Box, type Player, playback } from "../../core/studioMedia";

type Props = {
  box: Box;
  player: Player;
  offset: number;
  audible: boolean;
  setAudible: (enabled: boolean) => void;
};

export function MediaSurface(props: Props) {
  return (
    <div className="room-media" style={props.box} data-kind={props.player.kind}>
      {props.player.kind === "youtube" ? (
        <YouTube key={props.player.resource} {...props} />
      ) : (
        <LocalPlayer {...props} />
      )}
    </div>
  );
}

function LocalPlayer({ player, offset, audible, setAudible }: Props) {
  const ref = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState("Loading…");
  const [blocked, setBlocked] = useState(false);
  const { cue, resource, kind } = player;
  const { source, position, startedAt, end } = cue;
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let disposed = false;
    let pending = false;
    let waiting = false;
    function sync() {
      if (!element || disposed) return;
      if (element.error) {
        setStatus("Unavailable");
        return;
      }
      if (!element.readyState) {
        setStatus("Loading…");
        return;
      }
      const { at, playing } = playback(
        { source, position, startedAt, end },
        Date.now() + offset,
        element.duration,
      );
      if (!playing && !element.paused) element.pause();
      if (
        !element.seeking &&
        Math.abs(at - element.currentTime) > (playing ? 0.35 : 0.06)
      )
        element.currentTime = at;
      if (playing && element.paused && !waiting && !pending) {
        pending = true;
        element
          .play()
          .catch(() => {
            if (!disposed) {
              waiting = true;
              setBlocked(true);
            }
          })
          .finally(() => {
            pending = false;
          });
      }
      const t = Math.floor(element.currentTime);
      const label =
        element.seeking || (playing && element.readyState < 3)
          ? "Loading…"
          : playing && element.paused
            ? "Join"
            : playing
              ? "Live"
              : "Paused";
      setStatus(
        label +
          " · " +
          Math.floor(t / 60) +
          ":" +
          String(t % 60).padStart(2, "0"),
      );
    }
    setBlocked(false);
    const timer = window.setInterval(sync, 250);
    element.addEventListener("loadedmetadata", sync);
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      disposed = true;
      window.clearInterval(timer);
      element.removeEventListener("loadedmetadata", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [source, position, startedAt, end, offset]);
  function sound() {
    const el = ref.current;
    if (!el) return;
    const enable = blocked || !audible;
    el.muted = !enable;
    setAudible(enable);
    setBlocked(false);
    if (enable && playback(cue, Date.now() + offset, el.duration).playing) {
      void el.play().catch(() => setBlocked(true));
    }
  }
  // Keep a single element for subsequent clips so a local gesture can unlock
  // playback. Muting is a viewer preference and never a shared action.
  return (
    <>
      {kind === "video" ? (
        <video
          ref={ref}
          aria-label="Shared video"
          playsInline
          src={resource}
          muted={!audible}
          preload="auto"
        />
      ) : (
        <audio
          ref={ref}
          aria-label="Shared audio"
          src={resource}
          muted={!audible}
          preload="auto"
        />
      )}
      <div className="room-transport">
        <span>{status}</span>
        <button type="button" onClick={sound}>
          {blocked ? "Join playback" : audible ? "Mute" : "Sound on"}
        </button>
      </div>
    </>
  );
}

// Talk only to this particular provider frame. No third-party script is
// installed in the Stoop document or exposed inside a generated app.
const origin = "https://www.youtube-nocookie.com";
function YouTube({ player, offset, box }: Props) {
  const [connected, connect] = useState(false);
  const [message, setMessage] = useState("");
  const ref = useRef<HTMLIFrameElement>(null);
  const small = box.width < 200 || box.height < 200;
  // Playback changes must not restart the provider's one-time handshake.
  const target = useEffectEvent((now: number, duration: number) =>
    playback(player.cue, now + offset, duration),
  );
  useEffect(() => {
    const frame = ref.current;
    if (!connected || small || !frame) return;
    let ready = false,
      failed = false,
      blocked = false;
    let seconds = 0,
      duration = 0,
      state = -1,
      sampled = 0,
      commanded = 0;
    function send(data: object) {
      frame?.contentWindow?.postMessage(JSON.stringify(data), origin);
    }
    function command(func: string, ...args: unknown[]) {
      send({ event: "command", func, args, id: 1, channel: "widget" });
    }
    const start = Date.now();
    function sync() {
      if (failed) return;
      const now = Date.now();
      if (!ready) {
        send({ event: "listening", id: 1, channel: "widget" });
        if (now - start > 10000)
          setMessage(
            "YouTube did not respond. Check your connection or choose another source.",
          );
        return;
      }
      if (state === 3 || now - commanded < 1100) return;
      const { playing, at } = target(now, duration);
      if (blocked && playing) return;
      if (blocked) {
        blocked = false;
        setMessage("");
      }
      const drift = Math.abs(
        at - seconds - (state === 1 ? (now - sampled) / 1000 : 0),
      );
      if (drift > (playing ? 1 : 0.25)) command("seekTo", at, true);
      if (playing && state !== 1) command("playVideo");
      else if (!playing && (state === 1 || drift > 0.25)) command("pauseVideo");
      if (drift > 0.25 || (playing && state !== 1)) commanded = now;
    }
    function receive(e: MessageEvent) {
      if (
        e.origin !== origin ||
        e.source !== frame?.contentWindow ||
        typeof e.data !== "string"
      )
        return;
      let data: { event?: string; info?: unknown };
      try {
        data = JSON.parse(e.data);
      } catch {
        return;
      }
      const info = data?.info as
        | { currentTime: number; duration: number; playerState: number }
        | undefined;
      if (data?.event === "onError") {
        failed = true;
        setMessage(
          "YouTube can’t play this video here. Choose another source.",
        );
        return;
      }
      if (data?.event === "onAutoplayBlocked") {
        blocked = true;
        setMessage("Press play in YouTube to join.");
        return;
      }
      if (
        data?.event === "onReady" ||
        data?.event === "alreadyInitialized" ||
        data?.event === "initialDelivery" ||
        data?.event === "infoDelivery"
      ) {
        if (!ready) {
          ready = true;
          setMessage("");
          for (const event of ["onError", "onStateChange", "onAutoplayBlocked"])
            command("addEventListener", event);
        }
        if (info && Number.isFinite(info.currentTime)) {
          seconds = info.currentTime;
          sampled = Date.now();
        }
        if (info && Number.isFinite(info.duration)) duration = info.duration;
        if (info && Number.isFinite(info.playerState)) state = info.playerState;
      } else if (
        data?.event === "onStateChange" &&
        typeof data.info === "number" &&
        Number.isFinite(data.info)
      )
        state = data.info;
      if (state === 1 && blocked) {
        blocked = false;
        setMessage("");
      }
    }
    window.addEventListener("message", receive);
    const timer = window.setInterval(sync, 350);
    sync();
    return () => {
      window.removeEventListener("message", receive);
      window.clearInterval(timer);
    };
  }, [connected, small]);
  if (small) return <span>Make room for the player (200 × 200).</span>;
  if (!connected)
    return (
      <div className="room-connect">
        <strong>YouTube · {player.resource}</strong>
        <span>
          Connect to YouTube to watch this video. Shared controls affect
          everyone.
        </span>
        <button type="button" onClick={() => connect(true)}>
          Connect to YouTube
        </button>
      </div>
    );
  return (
    <>
      <iframe
        ref={ref}
        src={
          origin +
          "/embed/" +
          player.resource +
          "?enablejsapi=1&playsinline=1&origin=" +
          encodeURIComponent(window.location.origin)
        }
        title="YouTube video player"
        referrerPolicy="strict-origin-when-cross-origin"
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      />
      {message && <span role="status">{message}</span>}
    </>
  );
}
