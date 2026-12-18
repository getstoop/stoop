import type { VoiceParticipant } from "../../gen/stoop/realtime/v1/realtime_pb";
import { CameraIcon, HeadphonesIcon, MicIcon, ScreenIcon } from "../VoiceIcons";

// The name plate on a tile: the markers never truncate, the name does.
// Muted is on every tile: the face you are looking at is where you
// wonder why someone has gone quiet. Deafened implies muted, so a
// deafened participant carries the marker too. Before we join, a tile
// is all there is of someone, so it also carries the marks the
// sidebar's list does (`marks`): deafened, camera, screen.
export function TileName({
  name,
  muted,
  marks,
}: {
  name: string;
  muted: boolean;
  marks?: VoiceParticipant;
}) {
  return (
    <span className="tile-name">
      {muted && (
        <span className="tile-muted" title="Muted">
          <MicIcon off />
        </span>
      )}
      {marks?.deafened && (
        <span className="tile-flag" title="Deafened">
          <HeadphonesIcon off />
        </span>
      )}
      {marks?.screenSharing && (
        <span className="tile-flag live" title="Sharing their screen">
          <ScreenIcon />
        </span>
      )}
      {marks?.camera && (
        <span className="tile-flag live" title="Camera on">
          <CameraIcon />
        </span>
      )}
      <span className="tile-label">{name}</span>
    </span>
  );
}
