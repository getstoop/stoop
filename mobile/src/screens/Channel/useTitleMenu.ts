import { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler } from "react-native";
import { Easing, type SharedValue, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

// A header's title menu, as its header holds it (ScreenHeader, for
// TitleMenu): whether it is open, whether what it holds is still drawn
// (`present`: until the card has closed over it), and how far open the
// card is, 0 to 1, which every part of the morph is drawn from.
export type TitleMenuState = {
  open: boolean;
  present: boolean;
  progress: SharedValue<number>;
  toggle: () => void;
  close: () => void;
};

// The way open and the way shut, on a sheet's curve (useSheet): the
// card crosses a good part of the screen, so longer than tokens.dur.
// At once under Reduce Motion (Reanimated's default).
const CURVE = Easing.bezier(0.2, 0, 0, 1);
const IN = { duration: 320, easing: CURVE };
const OUT = { duration: 240, easing: CURVE };

// Closed by Android's back while open, and whenever it is no longer
// `available`: its screen has lost focus, or stopped offering a menu.
// The screen comes back with it closed.
export function useTitleMenu(available: boolean): TitleMenuState {
  const [open, setOpen] = useState(false);
  const [present, setPresent] = useState(false);
  const progress = useSharedValue(0);
  const isOpen = useRef(false);

  // The card has closed: what it held goes, unless it was opened again
  // meanwhile.
  const gone = useCallback(() => {
    if (!isOpen.current) setPresent(false);
  }, []);
  const move = useCallback(
    (next: boolean) => {
      if (isOpen.current === next) return;
      isOpen.current = next;
      setOpen(next);
      if (next) {
        setPresent(true);
        progress.value = withTiming(1, IN);
        return;
      }
      // A close cut short by the next open decides nothing.
      progress.value = withTiming(0, OUT, (finished) => {
        if (finished) scheduleOnRN(gone);
      });
    },
    [progress, gone],
  );
  const toggle = useCallback(() => move(!isOpen.current), [move]);
  const close = useCallback(() => move(false), [move]);

  useEffect(() => {
    if (!available) close();
  }, [available, close]);
  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      close();
      return true;
    });
    return () => sub.remove();
  }, [open, close]);

  return { open, present, progress, toggle, close };
}
