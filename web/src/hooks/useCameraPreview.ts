import type { Track } from "livekit-client";
import { useEffect, useState } from "react";
import { callCameraCapture } from "../api/outgoingCamera";
import { openInput, stopTracks } from "../api/recorder";
import { describeMediaError } from "../api/voice";
import { useVoiceStore } from "../stores/voice";
import { useDevices } from "./useDevices";

// The cameras and a preview of the chosen one, for the camera menu and
// the camera and microphone check ("the menu" below is whichever shows
// it). With the
// call's camera on, the preview is the track the call publishes, already
// open, never a second capture of the same camera. With it off, the menu
// opens the chosen camera itself, for the preview alone, asking for the
// picture the call asks for (api/outgoingCamera.ts): the capture is
// never handed to LiveKit, and it lives in the effect below, whose
// cleanup stops it when the menu closes (the menu's content unmounts),
// the call's camera comes on, or another camera is picked, so the
// camera's light goes out with the menu.
//
// Before the camera has been allowed, the browser lists cameras without
// ids or names (useDevices lists none of them), so the first capture
// opens the default camera, and with that permission given the cameras
// are listed again (listedFor). The capture waits for the first listing,
// so where the names are already known it opens the camera shown as
// chosen and is not opened twice.
export function useCameraPreview(enabled: boolean) {
  const cameraOn = useVoiceStore((s) => s.cameraOn);
  const track = useVoiceStore((s): Track | null => {
    if (!s.cameraOn) return null;
    const ref = Object.values(s.tracks).find(
      (t) => t.local && t.source === "camera",
    );
    return ref?.track ?? null;
  });
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { devices, current, listed } = useDevices(
    "videoinput",
    enabled,
    stream,
  );
  const wanted = current?.deviceId;

  useEffect(() => {
    setError(null);
    if (!enabled || !listed || cameraOn) return;
    let stopped = false;
    let opened: MediaStream | null = null;
    openInput("video", callCameraCapture(), wanted, false).then(
      (media) => {
        if (stopped) {
          stopTracks(media);
          return;
        }
        opened = media;
        setStream(media);
      },
      (err) => {
        if (!stopped) setError(describeMediaError(err, "Camera"));
      },
    );
    return () => {
      stopped = true;
      if (opened) stopTracks(opened);
      setStream(null);
    };
  }, [enabled, listed, cameraOn, wanted]);

  return { devices, current, track, stream, error };
}
