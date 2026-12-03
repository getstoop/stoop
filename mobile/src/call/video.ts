// The call's pictures: whose video there is for this phone to draw, by
// person and by source, as web's track registry is keyed
// (web/src/stores/voice.ts trackKey), this phone's own camera included
// while it is on. Plain rules: the track itself is LiveKit's and is
// only carried here, for the one component that draws it
// (CallPicture.tsx).

// A camera, or a shared screen.
export type VideoSource = "camera" | "screen";

// Which of the phone's cameras: the one facing its holder, or the one
// on its back.
export type Facing = "front" | "back";

export type Picture = {
  userId: string;
  source: VideoSource;
  // This phone's own camera, which it sends: drawn from the camera
  // itself, not from the room. Unset on everyone else's.
  own?: true;
  // Which camera an own picture comes from.
  facing?: Facing;
  // LiveKit's own, whatever livekit.ts put there: the same object for as
  // long as it is the same track, and another once it has been replaced.
  track: object;
  // Its shape, width over height, as its owner published it; unset
  // while the room hasn't said. A shared window's can be anything.
  aspect?: number;
};

// A publication in the room, as much of LiveKit's as the rules read.
export type Published = {
  kind: string;
  // LiveKit's name for where the track comes from.
  source: string;
  isMuted: boolean;
  // There once this phone is subscribed to it.
  track?: object;
  // Where its track came among all this phone has subscribed to in the
  // call, counting up: unset counts as first.
  order?: number;
  // The size it was published at, when the room knows.
  dimensions?: { width: number; height: number };
};

// LiveKit's sources that are pictures the app knows, as web's
// videoSource (web/src/api/voice.ts).
function videoSource(source: string): VideoSource | undefined {
  if (source === "camera") return "camera";
  if (source === "screen_share") return "screen";
  return undefined;
}

// Someone in the room and what they publish. This phone's own entry
// says so (`own`), with the camera its picture comes from.
export type Publisher = {
  identity: string;
  publications: Published[];
  own?: { facing: Facing };
};

// The pictures there are to draw in the room: each video track this
// phone is subscribed to that is not muted, and its own camera while it
// sends one. A camera turned off on web is a muted track, not an
// unpublished one (web keeps the publication so it comes back fast), so
// it leaves the list and returns.
//
// In the order their tracks arrived, oldest first, as web's registry
// numbers its own (web/src/stores/voice.ts `order`): the newest shared
// screen is the last one. A camera turned off and on keeps its track,
// and so its place.
export function pictures(people: Publisher[]): Picture[] {
  const found: Picture[] = [];
  const orders = new Map<Picture, number>();
  for (const person of people) {
    for (const published of person.publications) {
      const source = videoSource(published.source);
      if (published.kind !== "video" || !source || published.isMuted || !published.track) continue;
      // The phone sends a camera and nothing else.
      if (person.own && source !== "camera") continue;
      // One picture per person and source: the first, should LiveKit
      // ever hold two.
      if (pictureOf(found, person.identity, source)) continue;
      const { width = 0, height = 0 } = published.dimensions ?? {};
      const picture: Picture = { userId: person.identity, source, track: published.track };
      if (width > 0 && height > 0) picture.aspect = width / height;
      if (person.own) {
        picture.own = true;
        picture.facing = person.own.facing;
      }
      found.push(picture);
      orders.set(picture, published.order ?? 0);
    }
  }
  // Ties stay in the room's own order.
  found.sort((one, other) => (orders.get(one) ?? 0) - (orders.get(other) ?? 0));
  return found;
}

// Someone's picture from one source, if there is one.
export function pictureOf(list: Picture[], userId: string, source: VideoSource): Picture | undefined {
  return list.find((picture) => picture.userId === userId && picture.source === source);
}

// Whether a picture is drawn as a mirror would show it: this phone's
// own, from the camera facing its holder, who expects to move as in a
// mirror. What is sent is never mirrored, so nobody else's is drawn so,
// and the back camera shows what it points at the right way round.
export function mirrored(picture: Pick<Picture, "own" | "facing">): boolean {
  return !!picture.own && picture.facing === "front";
}

// The other camera.
export function otherFacing(facing: Facing): Facing {
  return facing === "front" ? "back" : "front";
}

// What the button that switches cameras is called, by the camera in
// use now.
export function flipLabel(facing: Facing): string {
  return `Switch to the ${otherFacing(facing)} camera`;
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

// Whether two lists hold the same pictures, of the same shape, in the
// same order.
export function samePictures(one: Picture[], other: Picture[]): boolean {
  return (
    one.length === other.length &&
    one.every((picture, at) => {
      const { userId, source, track, aspect, own, facing } = other[at];
      return (
        picture.userId === userId &&
        picture.source === source &&
        picture.track === track &&
        picture.aspect === aspect &&
        picture.own === own &&
        picture.facing === facing
      );
    })
  );
}
