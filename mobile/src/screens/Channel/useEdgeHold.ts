import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { type FlatList, Platform } from "react-native";
import { createEdgeHold } from "./edgeHold";

// A channel's or a thread's list at its newest edge: whether it follows
// new rows there by itself (`following`), and on Android the hold that
// keeps it there while what arrives is drawn (edgeHold), which that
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
  // The list follows while the range reaches the newest message, and not
  // yet in the render that makes it so, whose rows are a page arriving at
  // that edge and not a message.
  const [following, setFollowing] = useState(!hasNewer);
  useEffect(() => setFollowing(!hasNewer), [hasNewer]);
  const lastHeld = useRef("");
  useEffect(() => {
    const several = (messages.at(-2)?.id ?? "") > lastHeld.current;
    lastHeld.current = newestId;
    if (Platform.OS === "android" && following && !hasNewer) edgeHold.arrived(several, atEdge);
  }, [newestId]);
  useEffect(() => {
    if (landing || !active) edgeHold.release();
  }, [edgeHold, landing, active]);
  return { edgeHold, following };
}
