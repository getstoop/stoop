// The call's pictures: whose video the room has for this phone to draw,
// by person and by source, as web's track registry is keyed
// (web/src/stores/voice.ts trackKey). Plain rules: the track itself is
// LiveKit's and is only carried here, for the one component that draws
// it (CallPicture.tsx).

// A camera, or a shared screen. The Stage draws cameras only so far.
export type VideoSource = "camera" | "screen";

export type Picture = {
  userId: string;
  source: VideoSource;
  // LiveKit's own, whatever livekit.ts put there: the same object for as
  // long as it is the same track, and another once it has been replaced.
  track: object;
};

// A publication in the room, as much of LiveKit's as the rules read.
export type Published = {
  kind: string;
  // LiveKit's name for where the track comes from.
  source: string;
  isMuted: boolean;
  // There once this phone is subscribed to it.
  track?: object;
};

// LiveKit's sources that are pictures the app knows, as web's
// videoSource (web/src/api/voice.ts).
function videoSource(source: string): VideoSource | undefined {
  if (source === "camera") return "camera";
  if (source === "screen_share") return "screen";
  return undefined;
}

// The pictures there are to draw among everyone else in the room: each
// video track this phone is subscribed to that is not muted. A camera
// turned off is a muted track, not an unpublished one (web keeps the
// publication so it comes back fast), so it leaves the list and returns.
export function pictures(people: { identity: string; publications: Published[] }[]): Picture[] {
  const found: Picture[] = [];
  for (const person of people) {
    for (const published of person.publications) {
      const source = videoSource(published.source);
      if (published.kind !== "video" || !source || published.isMuted || !published.track) continue;
      // One picture per person and source: the first, should LiveKit
      // ever hold two.
      if (pictureOf(found, person.identity, source)) continue;
      found.push({ userId: person.identity, source, track: published.track });
    }
  }
  return found;
}

// Someone's picture from one source, if there is one.
export function pictureOf(list: Picture[], userId: string, source: VideoSource): Picture | undefined {
  return list.find((picture) => picture.userId === userId && picture.source === source);
}

// Counts the views drawing one picture. What it returns is called by a
// view as it starts to draw, and gives back the way to say it stopped
// (once; saying so again is nothing). `onChange` hears when the first
// view starts and when the last one stops.
export function drawn(onChange: (drawing: boolean) => void): () => () => void {
  let views = 0;
  return () => {
    views += 1;
    if (views === 1) onChange(true);
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      views -= 1;
      if (views === 0) onChange(false);
    };
  };
}

// Whether two lists hold the same pictures in the same order.
export function samePictures(one: Picture[], other: Picture[]): boolean {
  return (
    one.length === other.length &&
    one.every((picture, at) => {
      const { userId, source, track } = other[at];
      return picture.userId === userId && picture.source === source && picture.track === track;
    })
  );
}
