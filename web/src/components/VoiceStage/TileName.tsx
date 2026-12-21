import { MicIcon } from "../VoiceIcons";

// The name plate on a tile: the marker never truncates, the name does.
// Muted is on every tile: the face you are looking at is where you
// wonder why someone has gone quiet. Deafened implies muted, so a
// deafened participant carries the marker too.
export function TileName({ name, muted }: { name: string; muted: boolean }) {
  return (
    <span className="tile-name">
      {muted && (
        <span className="tile-muted" title="Muted">
          <MicIcon off />
        </span>
      )}
      <span className="tile-label">{name}</span>
    </span>
  );
}
