import { useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useChannelRecord } from "../../api/dms";
import { capText, DEFAULT_MAX_ATTACHMENT_BYTES } from "../../api/files";
import { useInstanceStatus } from "../../api/queries";
import {
  addScreenClip,
  discardRecording,
  failScreenClip,
} from "../../api/recording";
import {
  clipLengthWords,
  clipSizeWords,
  sentenceStart,
} from "../../core/clips";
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
// (api/recording.ts), and says so when the clip cannot be added: the
// conversation is gone or will not open, its message is full, or the
// file is bigger than the server takes. It closes on Discard or Add
// only (the modal frame's dismissable is off): minutes of work are not
// thrown away by Escape or a press beside it.
export function ScreenReview() {
  const origin = useRecorderStore((s) => s.recording?.origin);
  const place = useRecorderStore((s) => s.recording?.place);
  const clip = useRecorderStore((s) => s.recording?.clip);
  const error = useRecorderStore((s) => s.recording?.error);
  const adding = useRecorderStore((s) => !!s.recording?.adding);
  const navigate = useNavigate();
  const router = useRouter();
  const narrow = useNarrowScreen();
  const { data: instanceStatus } = useInstanceStatus();
  const maxUploadBytes = instanceStatus
    ? Number(instanceStatus.maxUploadBytes)
    : DEFAULT_MAX_ATTACHMENT_BYTES;
  const spaceId = place?.spaceId ?? "";
  const channelId = origin?.channelId ?? "";
  // Gone once the list it would be in has loaded without it.
  const { channel, loaded } = useChannelRecord(spaceId, channelId);
  const gone = loaded && !channel;
  // "" while the place had no name when the recording began.
  const where = place?.label ?? "";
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
    if (clip.file.size > maxUploadBytes) {
      failScreenClip(
        `This recording is larger than this server allows (${capText(maxUploadBytes)}).`,
      );
      return;
    }
    if (gone) {
      failScreenClip(
        `${sentenceStart(where || "the conversation")} is no longer there.`,
      );
      return;
    }
    addScreenClip();
    const rootId = origin.threadRootId;
    const openThread = () => {
      if (!rootId) return;
      const open = useSidePanelStore.getState().open;
      const shown =
        open?.kind === "thread" &&
        open.params.channelId === channelId &&
        open.params.rootId === rootId;
      if (!shown) openSidePanel("thread", { spaceId, channelId, rootId });
    };
    const path = spaceId ? `/s/${spaceId}/c/${channelId}` : `/dm/${channelId}`;
    if (router.state.location.pathname === path) {
      const panel = useSidePanelStore.getState();
      if (rootId) openThread();
      // On a narrow screen the panel covers the channel's composer.
      else if (narrow && panel.open) panel.close();
      return;
    }
    const arrived = spaceId
      ? navigate({
          to: "/s/$spaceId/c/$channelId",
          params: { spaceId, channelId },
        })
      : navigate({ to: "/dm/$channelId", params: { channelId } });
    // The thread opens once the page is its channel's: on a narrow
    // screen leaving a page closes the panel, one opened for the
    // destination before the move as well.
    arrived.then(() => {
      if (useRecorderStore.getState().recording?.adding) openThread();
    });
  };
  const discard = () => {
    if (settled()) discardRecording();
  };
  return (
    <Modal
      title="Screen recording"
      onClose={() => {}}
      dismissable={false}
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
            {adding
              ? "Adding…"
              : where
                ? `Add to message in ${where}`
                : "Add to message"}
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
          <a
            className="screen-review-download"
            href={src}
            download={clip.file.name}
          >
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
  );
}
