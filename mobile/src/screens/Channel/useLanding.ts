import type { Landing } from "@stoop/core/channelScreen";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import type { FlatList } from "react-native";
import { CENTRED, type LandingEvent, type LandingTimer, landingNext, NO_LANDING } from "./landing";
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
  onLaidOut,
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
  // Each row laid out, and the list's height (useRowPlacement).
  onLaidOut?: () => void;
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

  const latest = useRef({ rows, flash, onBottom, onLanded, onLaidOut });
  latest.current = { rows, flash, onBottom, onLanded, onLaidOut };
  // The landing under way (landing.ts landingNext), and its two waits.
  const state = useRef(NO_LANDING);
  const timers = useRef<Record<LandingTimer, ReturnType<typeof setTimeout> | null>>({ giveUp: null, settle: null });
  const disarm = useCallback((timer: LandingTimer) => {
    const armed = timers.current[timer];
    if (armed) clearTimeout(armed);
    timers.current[timer] = null;
  }, []);

  const placement = useRowPlacement(head, () => {
    latest.current.onLaidOut?.();
    const { phase, key } = state.current;
    if (phase === "waiting" && placement.laidOut(key)) tell.current({ type: "laidOut", key });
  });
  // What happened, told to the landing, and what it says to do, done.
  const tell = useRef<(event: LandingEvent) => void>(() => {});
  tell.current = (event) => {
    const next = landingNext(state.current, event);
    state.current = next.state;
    for (const effect of next.effects) {
      switch (effect.type) {
        case "bottom":
          list.current?.scrollToOffset({ offset: 0, animated: false });
          latest.current.onBottom();
          break;
        case "near":
        case "place": {
          const index = latest.current.rows.findIndex((row) => row.key === effect.key);
          if (index < 0) break;
          const where = effect.type === "place" ? placement.placementOf(effect.key) : CENTRED;
          list.current?.scrollToIndex({ index, animated: false, ...where });
          break;
        }
        case "flash":
          latest.current.flash(effect.id);
          break;
        case "show":
          setPlaced(effect.landOn);
          break;
        case "landed":
          latest.current.onLanded();
          break;
        case "arm": {
          const { timer } = effect;
          disarm(timer);
          timers.current[timer] = setTimeout(
            () => {
              timers.current[timer] = null;
              tell.current({ type: "timer", timer });
            },
            timer === "settle" ? SETTLE_MS : GIVE_UP_MS,
          );
          break;
        }
        case "disarm":
          disarm(effect.timer);
          break;
      }
    }
  };
  useEffect(() => () => tell.current({ type: "gone" }), []);

  useEffect(() => {
    if (!ready) return;
    const index = landOn && landOn !== "bottom" ? rows.findIndex((row) => shows(row, landOn.id)) : -1;
    const key = rows[index]?.key;
    tell.current({
      type: "landing",
      landOn,
      row: key === undefined ? null : { key, laidOut: placement.laidOut(key) },
      opening,
      onTop,
    });
  }, [landOn, rows, ready, onTop, opening, shows, placement]);

  // The list scrolled: the scroll a placed row was waiting on.
  const onScrolled = useCallback(() => tell.current({ type: "scrolled" }), []);

  return {
    unseen,
    onScrolled,
    cells: placement.cells,
    onListLayout: placement.onListLayout,
    placementOf: placement.placementOf,
    heightOf: placement.heightOf,
    viewport: placement.viewport,
  };
}
