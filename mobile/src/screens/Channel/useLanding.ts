import type { Landing } from "@stoop/core/channelScreen";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import type { FlatList } from "react-native";
import { CENTRED, landingStep } from "./landing";
import { useRowPlacement } from "./useRowPlacement";

// How long a landing waits for the list's word before it is taken as
// made: for the scroll event after a row was placed (none comes when the
// list was there already), and for a row to be laid out at all.
const SETTLE_MS = 250;
const GIVE_UP_MS = 2000;

// The channel's list landing where its log says (`landOn`), once this
// screen is the one on top: at the bottom, or on a row, placed by where
// the list has laid it out (landing.ts) and ringed (`flash`). Under
// another screen (a thread pushed on the reply found) the row is placed
// all the same, so the list is in place when it shows again, and the
// landing is made, ring and all, once the screen is back on top.
//
// A range replaced is a list mounted afresh (the screen keys its list by
// `mount`, the log's generation), since the list keeps what it knew of
// the rows before, their places and which was first, and scrolls and
// holds its place by that otherwise. Such a list, mounted for a landing
// on a row, draws its whole page at once, unseen (`unseen`), and is
// shown once the row is placed. In a list that was there already, a row
// it has not drawn is scrolled near first and placed once drawn.
//
// The landing is owed to the log until the list has told of the scroll
// that made it (`onScrolled`, from the list's onScroll): the log asks for
// no newer page while one is owed (channelEngine retryNewer), and a list
// just mounted reports its newest edge reached until it knows it has
// moved. Said made any sooner, the page after the one landed on was asked
// for at once, and its rows arriving at the list's newest edge moved the
// row landed on out of view.
export function useLanding<Row extends { key: string }>({
  list,
  rows,
  landOn,
  mount,
  ready,
  onTop,
  head,
  shows,
  flash,
  onBottom,
  onLanded,
}: {
  list: RefObject<FlatList<Row> | null>;
  // Newest first, as the list draws them.
  rows: Row[];
  landOn: Landing | null;
  // What the list is keyed by: another value is another list.
  mount: string;
  // The list is drawn, and this screen is the one on top.
  ready: boolean;
  onTop: boolean;
  // How far down the header over the list's head reaches.
  head: number;
  // Whether the row is the message's. Not made anew each render.
  shows: (row: Row, messageId: string) => boolean;
  flash: (messageId: string) => void;
  onBottom: () => void;
  onLanded: () => void;
}) {
  // The landing the list shown was mounted for, if it was for one on a
  // row: still owed, the list is opening on it, and unseen until its row
  // is placed (or turns out not to be coming).
  const mounted = useRef<{ mount: string; landOn: Landing | null }>({ mount: "", landOn: null });
  if (mounted.current.mount !== mount) {
    mounted.current = { mount, landOn: landOn !== null && landOn !== "bottom" ? landOn : null };
  }
  const opening = landOn !== null && mounted.current.landOn === landOn;
  const [placed, setPlaced] = useState<Landing | null>(null);
  const unseen = opening && placed !== landOn;

  const latest = useRef({ rows, flash, onLanded });
  latest.current = { rows, flash, onLanded };
  // The landing waiting on its row to be laid out (`quiet` under another
  // screen), and the wait for the list's word after one placed.
  const owed = useRef<{ key: string; id: string; landOn: Landing; quiet: boolean } | null>(null);
  const settling = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopTimer = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => stopTimer, [stopTimer]);

  const made = useCallback(() => {
    stopTimer();
    owed.current = null;
    settling.current = false;
    latest.current.onLanded();
  }, [stopTimer]);

  // The row owed, placed once it is laid out: tried as each row is, and
  // as the list is measured.
  const tryPlace = useRef(() => {});
  const placement = useRowPlacement(head, () => tryPlace.current());
  const placeOwed = useCallback(() => {
    const waiting = owed.current;
    if (!waiting || !placement.laidOut(waiting.key)) return;
    owed.current = null;
    stopTimer();
    const index = latest.current.rows.findIndex((row) => row.key === waiting.key);
    if (index >= 0) {
      list.current?.scrollToIndex({ index, animated: false, ...placement.placementOf(waiting.key) });
    }
    setPlaced(waiting.landOn);
    if (waiting.quiet) return;
    if (index < 0) {
      made();
      return;
    }
    latest.current.flash(waiting.id);
    settling.current = true;
    timer.current = setTimeout(made, SETTLE_MS);
  }, [list, placement, made, stopTimer]);
  tryPlace.current = placeOwed;

  useEffect(() => {
    if (!landOn || !ready) return;
    if (landOn === "bottom") {
      if (!onTop) return;
      list.current?.scrollToOffset({ offset: 0, animated: false });
      onBottom();
      made();
      return;
    }
    const index = rows.findIndex((row) => shows(row, landOn.id));
    if (index < 0) {
      setPlaced(landOn);
      if (onTop) made();
      return;
    }
    const waiting = { key: rows[index].key, id: landOn.id, landOn, quiet: !onTop };
    owed.current = waiting;
    settling.current = false;
    stopTimer();
    const step = landingStep(placement.laidOut(waiting.key), opening);
    if (step === "place") {
      placeOwed();
      return;
    }
    if (step === "near") list.current?.scrollToIndex({ index, animated: false, ...CENTRED });
    timer.current = setTimeout(() => {
      if (owed.current !== waiting) return;
      setPlaced(landOn);
      if (waiting.quiet) return;
      latest.current.flash(waiting.id);
      made();
    }, GIVE_UP_MS);
  }, [landOn, rows, ready, onTop, opening, list, shows, onBottom, made, placeOwed, stopTimer, placement]);

  // The list scrolled: the scroll a placed row was waiting on.
  const onScrolled = useCallback(() => {
    if (settling.current) made();
  }, [made]);

  return {
    unseen,
    onScrolled,
    cells: placement.cells,
    onListLayout: placement.onListLayout,
    placementOf: placement.placementOf,
  };
}
