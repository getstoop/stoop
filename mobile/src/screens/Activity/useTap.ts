import { useRef } from "react";
import type { GestureResponderEvent } from "react-native";
import { isTap } from "./tap";

// A Pressable's press handlers for a card or line of the Activity lists,
// where people swipe sideways: a Pressable counts a touch that ends on
// it as a press however far it travelled, so a swipe across one that
// nothing else takes (a card under Seen has no Read to swipe to) would
// open it. These do the press (onTap) only for a tap (tap.ts).
export function useTap(onTap: () => void) {
  // Where the press came down, across the screen; null with no touch down.
  const downX = useRef<number | null>(null);
  return {
    onPressIn: (event: GestureResponderEvent) => {
      downX.current = event.nativeEvent.pageX;
    },
    onPress: (event: GestureResponderEvent) => {
      const down = downX.current;
      downX.current = null;
      // A click that is not a touch has no pageX, whatever the type says.
      const upX: number | undefined = event.nativeEvent.pageX;
      if (isTap(down, upX)) onTap();
    },
  };
}
