import { type ClipFields, clipLabel } from "@stoop/core/clips";
import { ClipKind } from "@stoop/gen/stoop/chat/v1/message_pb";
import { micBlocked } from "./recording";

// A camera clip's rules on the phone, as plain arithmetic. The Camera
// button in the composer's card opens the system camera for a video
// (pickers.ts), and what it takes is held as any picked video is, with
// what marks it a clip: the upload then says `clip=camera` and the
// length (core/clips clipFormFields), and the timeline words it "Camera
// clip, 0:18". Its file is the system camera's, never the app's to
// delete or to upload again (recording.ts isRecording).

type Video = { kind: string; duration?: number; clip?: ClipFields };

// A video the camera took, marked a camera clip with the length the
// camera gave (milliseconds; none is sent when it gave none). Anything
// that is not a video is left as it is.
export function asCameraClip<Item extends Video>(picked: Item): Item & { clip?: ClipFields } {
  if (picked.kind !== "video") return picked;
  const durationMs = picked.duration !== undefined && picked.duration > 0 ? Math.round(picked.duration) : 0;
  return { ...picked, clip: { kind: "camera", durationMs } };
}

// Why the Camera button can't take a clip now, or null: the
// microphone's own reasons (recording.ts micBlocked), since nothing is
// recorded in a call, of any kind, nor while another composer records,
// and a clip takes one of the message's ten files.
export const cameraBlocked = micBlocked;

// Whether the microphone and the camera buttons are both off: during
// an edit, while a send is out, and from the press of either until it
// is done with (`recorderIdle` false from the microphone's press,
// `filming` from the camera's), so the two never run together.
export function captureOff(busy: { editing: boolean; sending: boolean; recorderIdle: boolean; filming: boolean }): boolean {
  return busy.editing || busy.sending || !busy.recorderIdle || busy.filming;
}

// What a held file is called to a screen reader: a camera clip by its
// kind and length ("Camera clip, 0:18"), since the camera names its
// file nothing worth reading; any other file by its name.
export function pendingName(file: { name: string; clip?: ClipFields }): string {
  return file.clip?.kind === "camera" ? clipLabel(ClipKind.CAMERA, file.clip.durationMs) : file.name;
}
