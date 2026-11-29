import { useNavigate, useRouter } from "@tanstack/react-router";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useChannelRecord } from "../../api/dms";
import {
  addScreenClip,
  discardRecording,
  failScreenClip,
} from "../../api/recording";
import { clipLengthWords, clipSizeWords } from "../../core/clips";
import { useNarrowScreen } from "../../hooks/useNarrowScreen";
import { useRecorderStore } from "../../stores/recorder";
import { openSidePanel, useSidePanelStore } from "../../stores/sidePanel";
import { Modal } from "../Modal";

// How long the buttons ignore presses after the dialog appears. It can
// open under the pointer, at the limit or when sharing is stopped from
// outside the app, and a press meant for what was there must not add or
// discard the clip.
const SETTLE_MS = 500;

// A finished screen recording, wherever the member is when it ends: the
// browser's own player on the recording in memory, its length and size,
// a way to save it, Discard, and Add, which goes back to the
// conversation it was made for and puts it among that composer's files.
// The dialog stays, holding the clip, until that composer has taken it
// (api/recording.ts), and says so when the conversation cannot be
// opened. It closes on Discard or Add only: minutes of work are not
// thrown away by Escape, the close button or a press beside it.
export function ScreenReview() {
  const origin = useRecorderStore((s) => s.recording?.origin);
  const place = useRecorderStore((s) => s.recording?.place);
  const clip = useRecorderStore((s) => s.recording?.clip);
  const error = useRecorderStore((s) => s.recording?.error);
  const adding = useRecorderStore((s) => !!s.recording?.adding);
  const navigate = useNavigate();
  const router = useRouter();
  const narrow = useNarrowScreen();
  const spaceId = place?.spaceId ?? "";
  const channelId = origin?.channelId ?? "";
  // Gone once the list it would be in has loaded without it.
  const { channel, loaded } = useChannelRecord(spaceId, channelId);
  const gone = loaded && !channel;
  const where = place?.label ?? "the conversation";
  const shownAt = useRef(performance.now());
  const settled = () => performance.now() - shownAt.current >= SETTLE_MS;

  const [src, setSrc] = useState<string>();
  const file = clip?.file;
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  if (!origin || !clip) return null;

  const add = () => {
    if (adding || !settled()) return;
    if (gone) {
      failScreenClip(`${where} is no longer there.`);
      return;
    }
    addScreenClip();
    const rootId = origin.threadRootId;
    const panel = useSidePanelStore.getState();
    if (rootId) {
      const open = panel.open;
      const shown =
        open?.kind === "thread" &&
        open.params.channelId === channelId &&
        open.params.rootId === rootId;
      if (!shown) openSidePanel("thread", { spaceId, channelId, rootId });
    } else if (narrow && panel.open) {
      // On a narrow screen the panel covers the channel's composer.
      panel.close();
    }
    const path = spaceId ? `/s/${spaceId}/c/${channelId}` : `/dm/${channelId}`;
    if (router.state.location.pathname === path) return;
    if (spaceId) {
      navigate({
        to: "/s/$spaceId/c/$channelId",
        params: { spaceId, channelId },
      });
    } else {
      navigate({ to: "/dm/$channelId", params: { channelId } });
    }
  };
  const discard = () => {
    if (settled()) discardRecording();
  };
  // Escape does nothing here, and is marked spent so that a thread's
  // panel behind the dialog does not close on it either.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") event.preventDefault();
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: marks a key for the panel outside; the controls are the dialog's own
    <div onKeyDown={onKeyDown}>
      <Modal
        title="Screen recording"
        onClose={() => {}}
        footer={
          <>
            <button type="button" className="chip" onClick={discard}>
              Discard
            </button>
            <button
              type="button"
              className="primary camera-clip-main"
              data-first-focus
              aria-disabled={adding || undefined}
              onClick={add}
            >
              Add to message in {where}
            </button>
          </>
        }
      >
        <div className="camera-clip">
          <div className="camera-clip-stage">
            <video
              className="camera-clip-recorded"
              aria-label="Recorded screen"
              src={src}
              controls
              playsInline
            >
              <track kind="captions" />
            </video>
          </div>
          <p className="camera-clip-length">
            {clipLengthWords(clip.durationMs)}, {clipSizeWords(clip.file.size)}
            {" · "}
            <a href={src} download={clip.file.name}>
              Download
            </a>
          </p>
          {error && (
            <p className="error camera-clip-error" role="alert">
              {error}
            </p>
          )}
          <p className="hint">
            Nothing is sent until you press Send in the message.
          </p>
        </div>
      </Modal>
    </div>
  );
}
