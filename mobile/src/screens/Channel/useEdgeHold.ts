import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FlatList } from "react-native";
import { createEdgeHold } from "./edgeHold";

// A channel's or a thread's list at its newest edge: whether it follows
// new rows there by itself (`following`), and the hold that keeps it
// there while what arrives is drawn (edgeHold), which that
// following can't be left to. What arrives with the reader at that edge
// counts as seen, so it has to come into view.
export function useEdgeHold<Row>({
  list,
  mount,
  messages,
  newestId,
  hasNewer,
  atEdge,
  landing,
  active,
}: {
  list: RefObject<FlatList<Row> | null>;
  // What the list is keyed by: each list has a hold of its own.
  mount: string;
  // The messages the list shows, oldest first, and the newest the range
  // holds, shown or not.
  messages: Message[];
  newestId: string;
  // The range stops short of the newest message.
  hasNewer: boolean;
  // The reader is at the newest edge, with no landing to be made further up.
  atEdge: boolean;
  // A landing is owed, so the list is on its way elsewhere.
  landing: boolean;
  // The app is in front.
  active: boolean;
}) {
  const edgeHold = useMemo(
    () => createEdgeHold(() => list.current?.scrollToOffset({ offset: 0, animated: false })),
    [list, mount],
  );
  // The list follows while the range reaches the newest message. Not from
  // the page that makes it so, though, whose rows arrive at that edge and
  // are not messages: the reader at the newest of the rows before it would
  // be taken past the whole page to its end. A render's wait is none, the
  // list being handed that page and the following together. So after such
  // a page the list follows once it tells of being at the newest message
  // (`atLatest`, from its scrolling), which the page's rows put it away
  // from. Rows too few for that leave it short of the edge by their
  // height, still counted as there, so it is taken the rest of the way
  // then, unless the reader's finger is on it. A page that shows nothing
  // new moves nothing, and a list that takes another's place starts at
  // its edge: those follow at once.
  const [following, setFollowing] = useState(!hasNewer);
  const shownNewest = messages.at(-1)?.id ?? "";
  const before = useRef({ mount, shownNewest });
  const short = useRef(hasNewer);
  short.current = hasNewer;
  useEffect(() => {
    if (hasNewer) setFollowing(false);
    else if (before.current.mount !== mount || before.current.shownNewest === shownNewest) setFollowing(true);
  }, [hasNewer, mount]);
  useEffect(() => {
    before.current = { mount, shownNewest };
  });
  const followingNow = useRef(following);
  followingNow.current = following;
  const atLatest = useCallback(() => {
    if (short.current || followingNow.current) return;
    setFollowing(true);
    if (!edgeHold.dragging()) list.current?.scrollToOffset({ offset: 0, animated: true });
  }, [edgeHold, list]);
  const lastHeld = useRef("");
  useEffect(() => {
    const several = (messages.at(-2)?.id ?? "") > lastHeld.current;
    lastHeld.current = newestId;
    if (following && !hasNewer) edgeHold.arrived(several, atEdge);
  }, [newestId]);
  useEffect(() => {
    if (landing || !active) edgeHold.release();
  }, [edgeHold, landing, active]);
  return { edgeHold, following, atLatest };
}
