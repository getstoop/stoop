import type { ChannelHeader } from "@stoop/core/channelHeader";
import { useEffect, useRef } from "react";
import { readShown } from "../Channel/readPass";
import type { ChannelEngine } from "../Channel/channelEngine";

// The thread marked read while it is on screen, by the channel's rule
// (readPass): up to the newest reply seen (`newestId`), or the whole
// thread from a range that stops short of its newest. A pass runs when any
// of these changes, the channel's header among them, as in the channel's
// own: it is loaded again each time the socket is back, so a read that
// failed with the connection is asked for again then.
export function useThreadRead({
  engine,
  rootId,
  header,
  loaded,
  newestId,
  readTo,
  hasNewer,
  onScreen,
}: {
  engine: Pick<ChannelEngine, "readThread">;
  rootId: string;
  header: ChannelHeader | null;
  // The replies are drawn.
  loaded: boolean;
  newestId: string;
  // The reader's marker in the thread, "" when they never read it.
  readTo: string;
  hasNewer: boolean;
  onScreen: boolean;
}) {
  const marked = useRef("");
  useEffect(() => {
    void readShown({ marked }, { loaded: loaded && !!newestId, newestId, readTo, live: !hasNewer, onScreen }, () =>
      engine.readThread(rootId, hasNewer ? "" : newestId),
    );
  }, [engine, rootId, header, loaded, newestId, readTo, hasNewer, onScreen]);
}
