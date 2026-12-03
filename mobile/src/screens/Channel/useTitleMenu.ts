import { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler } from "react-native";
import { Easing, type SharedValue, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

// A header's title menu, as its header holds it (ScreenHeader, for
// TitleMenu): whether it is open, whether what it holds is drawn
// (`present`: from the tap that opens it until the card has closed over
// it), how far open the card is, 0 to 1, which every part of the morph
// is drawn from, and the height of what it holds (`more`), which the
// card grows by.
export type TitleMenuState = {
  open: boolean;
  present: boolean;
  progress: SharedValue<number>;
  more: SharedValue<number>;
  // Counts the times the reader closed it, for the title to take a
  // screen reader's focus back.
  closes: number;
  toggle: () => void;
  close: () => void;
  // What it holds has been laid out, at this height.
  onContents: (height: number) => void;
};

// The way open and the way shut, on a sheet's curve (useSheet): the
// card crosses a good part of the screen, so longer than tokens.dur.
// At once under Reduce Motion (Reanimated's default).
const CURVE = Easing.bezier(0.2, 0, 0, 1);
const IN = { duration: 320, easing: CURVE };
const OUT = { duration: 240, easing: CURVE };

// The card starts to open only once what it holds has been laid out, so
// it knows how far down it grows before it moves, on every open. Closed
// by Android's back while open, and whenever it is no longer
// `available` (its screen has lost focus, or stopped offering a menu) or
// what it is the menu `of` has changed under it. The screen comes back
// with it closed.
export function useTitleMenu(available: boolean, of: string | undefined): TitleMenuState {
  const [open, setOpen] = useState(false);
  const [present, setPresent] = useState(false);
  const [closes, setCloses] = useState(0);
  const progress = useSharedValue(0);
  const more = useSharedValue(0);
  const isOpen = useRef(false);
  // Whether what it holds is laid out, and so the card may move.
  const measured = useRef(false);

  // The card has closed: what it held goes, unless it was opened again
  // meanwhile.
  const gone = useCallback(() => {
    if (isOpen.current) return;
    measured.current = false;
    setPresent(false);
  }, []);
  const move = useCallback(
    (next: boolean) => {
      if (isOpen.current === next) return;
      isOpen.current = next;
      setOpen(next);
      if (next) {
        // Opened again on its way shut, what it holds is still there.
        setPresent(true);
        if (measured.current) progress.value = withTiming(1, IN);
        return;
      }
      // A close cut short by the next open decides nothing.
      progress.value = withTiming(0, OUT, (finished) => {
        if (finished) scheduleOnRN(gone);
      });
    },
    [progress, gone],
  );
  const onContents = useCallback(
    (height: number) => {
      more.value = height;
      if (measured.current) return;
      measured.current = true;
      if (isOpen.current) progress.value = withTiming(1, IN);
    },
    [progress, more],
  );
  const close = useCallback(() => {
    if (isOpen.current) setCloses((count) => count + 1);
    move(false);
  }, [move]);
  const toggle = useCallback(() => {
    if (isOpen.current) close();
    else move(true);
  }, [move, close]);

  useEffect(() => {
    if (!available) move(false);
  }, [available, move]);
  const shownOf = useRef(of);
  useEffect(() => {
    if (shownOf.current === of) return;
    shownOf.current = of;
    move(false);
  }, [of, move]);
  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      close();
      return true;
    });
    return () => sub.remove();
  }, [open, close]);

  return { open, present, progress, more, closes, toggle, close, onContents };
}
