import { create } from "zustand";
import {
  type ChannelLog,
  channelItems,
  emptyLog,
  threadItems,
  type View,
  viewOf,
} from "../core/channelLog";
import { isFollowing } from "../core/unreads";
import type { Message } from "../gen/stoop/chat/v1/message_pb";

// The channel logs web holds (core/channelLog), one per channel on screen,
// and what a list reads from them. The requests that fill them are in
// channelLog.ts; this file is the store, its writes and its hooks.

// A view by name: a channel's timeline, or one thread's replies in it.
export type ViewRef = { channelId: string; rootId?: string };

export type ViewStatus = {
  // A page or a jump is out for the view.
  loading: boolean;
  // After a jump replaced the range: where the list lands once it has
  // rendered, cleared by the list through landed().
  landOn: { id: string } | "bottom" | null;
  // Where the list showing the view is, once it has landed; undefined
  // before that and once it has gone. atBottom: following its newest
  // row, at the end or with a follow scroll on the way to it (bottom.ts),
  // which is what an arrival is shown read by (followsNewest). atEnd: at
  // the end now (MessageList's NEAR_BOTTOM), which is what the reads wait
  // for (readsNewest, useAtEnd), so nothing is read before it is in view.
  atBottom?: boolean;
  atEnd?: boolean;
  // The list that said so: only it may take the reading back as it goes,
  // so a list leaving after another of the same view has landed (a voice
  // room's chat moving between the panel and the page) leaves the new
  // one's.
  atBottomBy?: object;
  // The message at the middle of a list that is away from its bottom,
  // kept when that list goes: the next list of the view (a voice room's
  // chat moving between the panel and the page, or shown again) lands
  // there, not at the bottom, which would read what the reader had not
  // reached. Nothing while the list follows its bottom.
  place?: string;
};

type LogsState = {
  logs: Record<string, ChannelLog>;
  status: Record<string, ViewStatus>;
};

export const useChannelLogStore = create<LogsState>(() => ({
  logs: {},
  status: {},
}));

export const viewKey = (view: ViewRef) =>
  view.rootId ? `${view.channelId}/${view.rootId}` : view.channelId;

// Requests out per view; loading while any is.
const out = new Map<string, number>();

export const logOf = (channelId: string): ChannelLog | undefined =>
  useChannelLogStore.getState().logs[channelId];

// The channel's log, started empty when the channel wasn't held, so events
// about it have somewhere to go while its first page is out.
export function ensureLog(channelId: string): ChannelLog {
  const held = logOf(channelId);
  if (held) return held;
  const started = emptyLog(channelId);
  useChannelLogStore.setState((state) => ({
    logs: { ...state.logs, [channelId]: started },
  }));
  return started;
}

// The log after the change, or undefined when the channel isn't held.
export function updateLog(
  channelId: string,
  change: (log: ChannelLog) => ChannelLog,
): ChannelLog | undefined {
  const { logs } = useChannelLogStore.getState();
  const before = logs[channelId];
  if (!before) return undefined;
  const after = change(before);
  if (after !== before)
    useChannelLogStore.setState({ logs: { ...logs, [channelId]: after } });
  return after;
}

// Forgetting a channel, or closing a thread's view, starts a new epoch for
// it: a request out for the old log or view answers to nobody, even once
// it is opened again. Keyed by channel id, or by a thread's view key.
const epochs = new Map<string, number>();

export const epochOf = (key: string): number => epochs.get(key) ?? 0;

// The epoch a request for a view answers under: its channel's and its
// own, either of which forgetting or closing moves on.
export const requestEpoch = (view: ViewRef): number =>
  epochOf(view.channelId) + epochOf(viewKey(view));

// A thread's view closed while its channel stays held: its status, its
// count of requests out and its epoch go.
export function closeView(view: ViewRef) {
  const key = viewKey(view);
  epochs.set(key, epochOf(key) + 1);
  out.delete(key);
  useChannelLogStore.setState((state) => {
    if (!(key in state.status)) return state;
    const { [key]: _gone, ...status } = state.status;
    return { status };
  });
}

export function forgetLog(channelId: string) {
  epochs.set(channelId, epochOf(channelId) + 1);
  useChannelLogStore.setState((state) => {
    const { [channelId]: _gone, ...logs } = state.logs;
    const status: Record<string, ViewStatus> = {};
    for (const [key, held] of Object.entries(state.status)) {
      if (key !== channelId && !key.startsWith(`${channelId}/`))
        status[key] = held;
    }
    return { logs, status };
  });
  for (const key of [...out.keys()]) {
    if (key === channelId || key.startsWith(`${channelId}/`)) out.delete(key);
  }
}

// The view's generation now, for a request to answer under; 0 for a view,
// or a channel, not yet held.
export function generationOf(view: ViewRef): number {
  const log = logOf(view.channelId);
  return log ? (viewOf(log, view.rootId)?.generation ?? 0) : 0;
}

// The view's range and flags now, outside React; undefined until its
// channel is held.
export function readView(view: ViewRef): View | undefined {
  const log = logOf(view.channelId);
  return log && viewOf(log, view.rootId);
}

// One held row now, outside React.
export const readRow = (channelId: string, id: string): Message | undefined =>
  logOf(channelId)?.rows.get(id);

// Whether the view has had its first page: opened and jumped move the
// generation, and a view before that shows nothing and is not at its
// start.
export const hasOpened = (view: View | undefined): boolean =>
  !!view && view.generation > 0;

export function beganLoading(view: ViewRef) {
  const key = viewKey(view);
  out.set(key, (out.get(key) ?? 0) + 1);
  setStatus(view, { loading: true });
}

export function endedLoading(view: ViewRef) {
  const key = viewKey(view);
  const left = (out.get(key) ?? 1) - 1;
  if (left > 0) out.set(key, left);
  else out.delete(key);
  setStatus(view, { loading: left > 0 });
}

export const setLanding = (view: ViewRef, landOn: ViewStatus["landOn"]) =>
  setStatus(view, { landOn });

// The list scrolled to where the jump asked.
export const landed = (view: ViewRef) => setStatus(view, { landOn: null });

// The list (`by`) told where it is: following its bottom or away from
// it, and whether it is at the end (the same unless a follow is under
// way).
export const setAtBottom = (
  view: ViewRef,
  atBottom: boolean,
  by: object,
  atEnd = atBottom,
  place?: string,
) =>
  setStatus(view, {
    atBottom,
    atEnd,
    atBottomBy: by,
    place: atBottom ? undefined : place,
  });

// The page showing the view has gone: the place its list kept was for
// a list of that page. A thread in the side panel may hold the channel's
// log on, and the page coming back is an opening like any other.
export const forgetPlace = (view: ViewRef) =>
  setStatus(view, { place: undefined });

// The list `by` has gone: its reading goes with it, unless another list
// of the view has spoken since.
export function leftBottom(view: ViewRef, by: object) {
  if (readStatus(view).atBottomBy !== by) return;
  setStatus(view, {
    atBottom: undefined,
    atEnd: undefined,
    atBottomBy: undefined,
  });
}

// A view's status lives only while its channel's log does.
function setStatus(view: ViewRef, change: Partial<ViewStatus>) {
  useChannelLogStore.setState((state) => {
    if (!state.logs[view.channelId]) return state;
    const key = viewKey(view);
    const current = state.status[key] ?? { loading: false, landOn: null };
    const next = { ...current, ...change };
    if (
      next.loading === current.loading &&
      next.landOn === current.landOn &&
      next.atBottom === current.atBottom &&
      next.atEnd === current.atEnd &&
      next.atBottomBy === current.atBottomBy &&
      next.place === current.place
    )
      return state;
    return { status: { ...state.status, [key]: next } };
  });
}

const NO_ITEMS: Message[] = [];
const IDLE: ViewStatus = { loading: false, landOn: null };

export const readStatus = (view: ViewRef): ViewStatus =>
  useChannelLogStore.getState().status[viewKey(view)] ?? IDLE;

// Following its bottom, or at its end, as its list last said, and not
// about to land elsewhere: a jump's landing moves the view before the
// list reads where it is again.
const settled = (
  status: ViewStatus | undefined,
  edge: "atBottom" | "atEnd",
): boolean => status?.[edge] === true && !status.landOn;

// Whether the view's list follows its newest row now (core/unreads
// isFollowing), outside React: a message arriving is brought into view,
// and shown read, only then; a follow scroll still on its way to the
// end counts, so a tall arrival is not taken for the reader leaving.
export function followsNewest(view: ViewRef): boolean {
  const state = useChannelLogStore.getState();
  return isFollowing(
    readView(view),
    settled(state.status[viewKey(view)], "atBottom"),
  );
}

// Whether the view's list is at its newest row now, outside React: what
// a read waits for, so it names only what is in view.
export function readsNewest(view: ViewRef): boolean {
  const state = useChannelLogStore.getState();
  return isFollowing(
    readView(view),
    settled(state.status[viewKey(view)], "atEnd"),
  );
}

// The list at its end as the reads take it, for core/unreads' read
// targets, which check the view's edge themselves.
export const useAtEnd = (view: ViewRef): boolean =>
  useChannelLogStore((state) => settled(state.status[viewKey(view)], "atEnd"));

// The list following its bottom as an arrival is shown read by: what the
// read hooks watch for the reader leaving it (api/shownRead.ts left).
export const useFollows = (view: ViewRef): boolean =>
  useChannelLogStore((state) =>
    settled(state.status[viewKey(view)], "atBottom"),
  );

// One held row by id, shown or not; undefined when the channel, or the
// row, isn't held.
export const useRow = (channelId: string, id: string): Message | undefined =>
  useChannelLogStore((state) => state.logs[channelId]?.rows.get(id));

// Each hook selects a value that stays the same object while nothing it
// shows changed (core/channelLog items), so a list redraws only for its
// own rows.
export const useChannelItems = (channelId: string): Message[] =>
  useChannelLogStore((state) => {
    const log = state.logs[channelId];
    return log ? channelItems(log) : NO_ITEMS;
  });

export const useThreadItems = (channelId: string, rootId: string): Message[] =>
  useChannelLogStore((state) => {
    const log = state.logs[channelId];
    return log ? threadItems(log, rootId) : NO_ITEMS;
  });

// The view's range and flags; undefined until the channel, or the
// thread, has been opened.
export const useView = (channelId: string, rootId?: string): View | undefined =>
  useChannelLogStore((state) => {
    const log = state.logs[channelId];
    return log ? viewOf(log, rootId) : undefined;
  });

export const useViewStatus = (view: ViewRef): ViewStatus =>
  useChannelLogStore((state) => state.status[viewKey(view)] ?? IDLE);
