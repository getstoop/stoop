import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMembers } from "../../api/queries";
import {
  type AppClient,
  type AppFixtures,
  type GitHubFeed,
  useRoomClock,
  useStudioInventory,
} from "../../api/studio";
import { type Box, playerBox, resolvePlayer } from "../../core/studioMedia";
import { sampleFeed } from "./GitHubBar";
import { MediaSurface } from "./MediaSurface";

export type Health = "ready" | "failed" | "interaction" | "surface";

type Props = {
  spaceId?: string;
  github?: GitHubFeed;
  onIssue?: (issue: number) => void;
  title: string;
  app: AppClient;
  presence: string[];
  play: (control: string, input?: string) => Promise<boolean>;
  activate: () => void;
  onHealth?: (status: Health) => void;
  rehearsal?: AppFixtures & { actor: number };
  onLivePort?: (port: MessagePort | null) => void;
};

// All untrusted markup and scripts live in an opaque sandbox. A port is
// bound to one mounted window. Shared cursors use separate, transient
// messages on live frames and never enter the app's state or action queue.
export function AppFrame({
  spaceId,
  github,
  onIssue,
  title,
  app,
  presence,
  play,
  activate,
  onHealth,
  rehearsal,
  onLivePort,
}: Props) {
  const caps = app.capabilities ?? [];
  // Labels can change. Scores, seats and authorization use the original
  // usernames. Rehearsals only see their synthetic players.
  const { data: members } = useMembers(spaceId ?? "");
  const displayNames = useMemo(() => {
    if (!members || rehearsal) return undefined;
    const allowed = new Set(app.people);
    return Object.fromEntries(
      members
        .filter((m) => allowed.has(m.username) && m.displayName)
        .map((m) => [m.username, m.displayName]),
    );
  }, [members, app.people, rehearsal]);
  const media = caps.includes("media");
  const [box, setBox] = useState<Box>();
  const [audible, setAudible] = useState(false);
  const { data: offset = 0 } = useRoomClock(
    caps.includes("timeline") ? spaceId : undefined,
  );
  const inventory = useStudioInventory(media ? spaceId : undefined);
  const assets = inventory.data?.assets;
  const clock = useRef({ offset, durations: {} });
  const player = media && resolvePlayer(app.state.media, caps, assets ?? []);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const channel = useRef<MessagePort | null>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    clock.current = {
      offset,
      durations: Object.fromEntries(
        (assets ?? []).map((a) => [a.source, a.seconds]),
      ),
    };
    channel.current?.postMessage({ op: "clock", ...clock.current });
  }, [assets, offset]);
  const latest = useRef(play);
  const report = useRef(onHealth);
  const snapshot = {
    state: app.state,
    displayNames,
    github: caps.includes("github")
      ? rehearsal
        ? sampleFeed
        : github
      : undefined,
    me: app.me,
    people: app.people,
    presence: app.people.filter((n) => presence.includes(n)),
  };
  const update = useRef(snapshot);
  useLayoutEffect(() => {
    latest.current = play;
    report.current = onHealth;
    if (rehearsal) return;
    if (
      update.current.state !== app.state ||
      update.current.displayNames !== displayNames ||
      update.current.github !== snapshot.github ||
      update.current.people !== app.people ||
      update.current.presence.join("\n") !== snapshot.presence.join("\n")
    ) {
      update.current = snapshot;
      channel.current?.postMessage({ op: "update", snapshot });
    }
  });
  const disconnect = useCallback(() => {
    window.clearTimeout(timer.current);
    observer.current?.disconnect();
    observer.current = null;
    onLivePort?.(null);
    channel.current?.close();
    channel.current = null;
  }, [onLivePort]);
  useLayoutEffect(() => disconnect, [disconnect]);
  function fail(reason: Health = "failed") {
    disconnect();
    setBox(undefined);
    setFailed(true);
    report.current?.(reason);
  }
  function connect(frame: HTMLIFrameElement) {
    // Unexpected navigation must never reconnect a replacement document.
    if (channel.current || !frame.contentWindow) {
      fail();
      return;
    }
    const { port1, port2 } = new MessageChannel();
    channel.current = port1;
    let queue = Promise.resolve();
    let pending = 0;
    let started = false;
    const times: number[] = [];
    timer.current = window.setTimeout(
      () => fail(),
      rehearsal || caps.includes("three") ? 20000 : 8000,
    );
    port1.onmessage = async ({ data }) => {
      if (channel.current !== port1 || !data || typeof data !== "object")
        return;
      if (data.op === "ready" && !started) {
        started = true;
        // Send the pinned engine into the opaque frame only on request.
        // This dependency is text, never a script executed in the parent.
        let three: string | undefined;
        if (caps.includes("three")) {
          try {
            three = (await import("./threeSource")).default;
          } catch {
            if (channel.current === port1) fail();
            return;
          }
          if (channel.current !== port1) return;
        }
        const size = () => ({
          width: frame.clientWidth,
          height: frame.clientHeight,
        });
        port1.postMessage({
          op: "start",
          three,
          ...size(),
          ...clock.current,
          media,
          html: app.html,
          css: app.css,
          js: app.js,
          rehearsal,
          snapshot: update.current,
        });
        observer.current = new ResizeObserver(() => {
          if (channel.current === port1)
            port1.postMessage({ op: "resize", ...size() });
        });
        observer.current.observe(frame);
      } else if (
        data.op === "focusIssue" &&
        !rehearsal &&
        started &&
        update.current.github?.issues.some((i) => i.number === data.number)
      ) {
        onIssue?.(data.number);
      } else if (data.op === "surface" && media && started && !rehearsal) {
        setBox(playerBox(data.box, frame.clientWidth, frame.clientHeight));
      } else if (data.op === "started") {
        window.clearTimeout(timer.current);
        if (!rehearsal) onLivePort?.(port1);
        report.current?.("ready");
      } else if (data.op === "failed") {
        fail(
          data.reason === "interaction" || data.reason === "surface"
            ? data.reason
            : "failed",
        );
      } else if (
        data.op === "action" &&
        !rehearsal &&
        started &&
        Number.isSafeInteger(data.id)
      ) {
        const { id, body } = data;
        const now = performance.now();
        while (times.length && times[0] < now - 1000) times.shift();
        if (
          pending >= 8 ||
          times.length >= 12 ||
          typeof body !== "string" ||
          body.length > 2048
        ) {
          port1.postMessage({ op: "ack", id, ok: false });
          return;
        }
        pending++;
        times.push(now);
        queue = queue.then(async () => {
          if (channel.current !== port1) return;
          const ok = await latest.current("dispatch", body).catch(() => false);
          // Allow React to commit the new revision before the next move.
          await new Promise((resolve) => window.setTimeout(resolve, 20));
          pending--;
          if (channel.current === port1)
            port1.postMessage({ op: "ack", id, ok });
        });
      }
    };
    frame.contentWindow.postMessage("connect-stoop-1", "*", [port2]);
  }
  if (failed)
    return (
      <div className="app-start">
        <strong>{title}</strong>
        <p role="alert">This app stopped. Try reloading it or edit the app.</p>
        <button
          type="button"
          className="studio-cta"
          onClick={() => {
            setFailed(false);
            setReload((i) => i + 1);
          }}
        >
          Reload app
        </button>
      </div>
    );
  const frame = (
    <iframe
      key={reload}
      title={title}
      className="studio-app"
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      src="/studio-runtime.html"
      onFocus={activate}
      onLoad={(e) => connect(e.currentTarget)}
    />
  );
  if (!media || rehearsal) return frame;
  return (
    <div className="room-stage">
      {frame}
      {box && player && (
        <MediaSurface
          player={player}
          offset={offset}
          box={box}
          audible={audible}
          setAudible={setAudible}
        />
      )}
      {inventory.isError && (
        <span className="room-missing" role="alert">
          Media library unavailable. Reopen the channel to retry.
        </span>
      )}
    </div>
  );
}
