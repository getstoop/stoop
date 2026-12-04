import { QUIET_HINT } from "../api/micLevel";
import {
  canChooseOutput,
  canShareScreen,
  leaveVoice,
  toggleCamera,
  toggleDeafen,
  toggleMute,
  toggleScreenShare,
} from "../api/voice";
import { useVoiceStore } from "../stores/voice";
import { DeviceMenu } from "./DeviceMenu";
import { MicLevel } from "./MicLevel";
import {
  CameraIcon,
  HangUpIcon,
  HeadphonesIcon,
  MicIcon,
  ScreenIcon,
} from "./VoiceIcons";
import { VoiceVolume } from "./VoiceVolume";

// The voice controls themselves — camera, screen, mic, deafen, volume.
// Both bars render this one set: the sidebar's VoiceBar, which follows
// you across spaces, and the StageBar over the video, which in full
// screen is the only one on the page. Two copies of these buttons would
// have drifted the first time one of them gained a state.
//
// In both, the camera and the mic carry a caret that picks the device
// (DeviceMenu), and the volume panel opens with the outputs where the
// output can be chosen. `layout` is the arrangement. "row" is the
// stage's pill of icon buttons, with the `extras` that only exist there
// (hide chat, full screen) after the toggles and the hang-up always
// last, and thin dividers parting each button-and-caret pair from what
// is beside it. "tiles" is the sidebar's one row of tiles, where
// Disconnect is not among them: the bar draws its own, apart, as the
// one action that ends the call. There nothing else names the devices
// or shows the mic working, so the carets' tooltips name the device in
// use, and the mic tile carries your level along its bottom edge
// (MicLevel) and turns warn, its tooltip saying why, while the mic has
// been quiet.
export function VoiceActions({
  layout,
  extras,
}: {
  layout: "row" | "tiles";
  extras?: React.ReactNode;
}) {
  const muted = useVoiceStore((s) => s.muted);
  const deafened = useVoiceStore((s) => s.deafened);
  const cameraOn = useVoiceStore((s) => s.cameraOn);
  const screenOn = useVoiceStore((s) => s.screenOn);
  // Camera and screen need a room to publish into; mute, deafen and
  // hang up are ours to press while the join is still in flight.
  const connected = useVoiceStore((s) => s.connection?.status === "connected");
  const row = layout === "row";
  const quiet = useVoiceStore((s) => !row && !s.muted && s.micLevel.quiet);
  const micLabel = muted ? "Unmute" : "Mute";
  const divider = row ? (
    <span className="voice-divider" aria-hidden="true" />
  ) : null;

  const camera = (
    <button
      type="button"
      className={`icon-button video ${cameraOn ? "live" : ""}`}
      aria-pressed={cameraOn}
      aria-label={cameraOn ? "Turn camera off" : "Turn camera on"}
      title={cameraOn ? "Turn camera off" : "Turn camera on"}
      disabled={!connected}
      onClick={() => toggleCamera()}
    >
      <CameraIcon off={!cameraOn} />
    </button>
  );
  const mic = (
    <button
      type="button"
      className={`icon-button ${muted ? "on" : ""} ${quiet ? "quiet" : ""}`}
      aria-pressed={muted}
      aria-label={micLabel}
      title={quiet ? `${micLabel}. ${QUIET_HINT}` : micLabel}
      onClick={() => toggleMute()}
    >
      <MicIcon off={muted} />
      {!row && <MicLevel />}
    </button>
  );
  return (
    <div className={`voice-actions ${layout}`}>
      <div className="voice-pair">
        {camera}
        <DeviceMenu kind="videoinput" named={!row} />
      </div>
      {canShareScreen() && (
        <>
          {divider}
          <button
            type="button"
            className={`icon-button video ${screenOn ? "live" : ""}`}
            aria-pressed={screenOn}
            aria-label={screenOn ? "Stop sharing" : "Share your screen"}
            title={screenOn ? "Stop sharing" : "Share your screen"}
            disabled={!connected}
            onClick={() => toggleScreenShare()}
          >
            <ScreenIcon off={!screenOn} />
          </button>
        </>
      )}
      {divider}
      <div className="voice-pair">
        {mic}
        <DeviceMenu kind="audioinput" named={!row} />
      </div>
      {divider}
      <button
        type="button"
        className={`icon-button ${deafened ? "on" : ""}`}
        aria-pressed={deafened}
        aria-label={deafened ? "Undeafen" : "Deafen"}
        title={deafened ? "Undeafen" : "Deafen"}
        onClick={() => toggleDeafen()}
      >
        <HeadphonesIcon off={deafened} />
      </button>
      <VoiceVolume output={canChooseOutput()} />
      {row && (
        <>
          {extras}
          {divider}
          <button
            type="button"
            className="icon-button danger"
            aria-label="Disconnect"
            title="Disconnect"
            onClick={() => leaveVoice()}
          >
            <HangUpIcon />
          </button>
        </>
      )}
    </div>
  );
}
