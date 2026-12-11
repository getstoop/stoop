// What the browser is asked for when it opens the camera you are seen
// through: the call's track (voice.ts hands this to the Room, which asks
// for it whenever LiveKit opens the camera) and the preview of that
// camera while the call's is off (hooks/useCameraPreview.ts, for the
// camera menu and the camera and microphone check). One definition,
// because the preview has to show the picture the call would send: a
// camera asked for nothing gives its default mode, often 640 by 480,
// and some give that by squeezing a wide picture. Camera clips keep
// their own (api/cameraRecorder.ts).

// 1080p at 30 frames a second, the values of LiveKit's h1080 preset,
// stated here so that the preview does not have to load LiveKit to ask
// alike. Each is a preference, not a demand: a camera that cannot do it
// gives the nearest it can.
export const CALL_CAMERA = {
  width: 1920,
  height: 1080,
  frameRate: 30,
  aspectRatio: 1920 / 1080,
} as const;

// The same as getUserMedia constraints, which is what LiveKit makes of
// the Room's videoCaptureDefaults. A new object each call, so no caller
// can change another's.
export function callCameraCapture(): MediaTrackConstraints {
  return { ...CALL_CAMERA };
}
