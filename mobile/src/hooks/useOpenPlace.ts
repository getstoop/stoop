import { useNavigation, useRouter } from "expo-router";
import { useCallback, useRef } from "react";
import { ROOM_ROUTE, screensOverRoom } from "../call/callBar";
import type { channelRoute, roomRoute } from "../screens/Channel/routes";
import { type ServerNavigation, serverStack } from "../servers/swapServer";

type Place = ReturnType<typeof channelRoute> | ReturnType<typeof roomRoute>;

// Opens a channel or a voice room over the screen in front, or in its
// place ("replace"). A voice room is on its server's stack once at
// most: one already there is gone back to, closing what is over it, and
// shown the side and the message asked for, as a new one opens on them.
// `focusAt` marks each such ask, so the same one made again is news.
// (Two copies would share the chat's log, and the second would not
// open it afresh.)
export function useOpenPlace(): (place: Place, how?: "push" | "replace") => void {
  const router = useRouter();
  const navigation = useNavigation<ServerNavigation>();
  const asks = useRef(0);
  return useCallback(
    (place, how = "push") => {
      const stack = place.pathname.endsWith(ROOM_ROUTE) ? serverStack(navigation) : undefined;
      const over = stack && screensOverRoom(stack.routes, stack.index, place.params);
      if (!stack || over === undefined) {
        router[how](place);
        return;
      }
      const { routes, index, key } = stack;
      const { focus, side } = place.params as { focus?: string; side?: string };
      navigation.dispatch({
        type: "SET_PARAMS",
        payload: { params: { focus, side, focusAt: `${Date.now()}.${++asks.current}` } },
        source: routes[index - over].key,
        target: key,
      });
      // POP counts from `source`, the screen in front (swapServer.ts).
      if (over) navigation.dispatch({ type: "POP", payload: { count: over }, source: routes[index].key, target: key });
    },
    [router, navigation],
  );
}
