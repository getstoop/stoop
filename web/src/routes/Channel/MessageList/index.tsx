import { useNavigate } from "@tanstack/react-router";
import {
  defaultRangeExtractor,
  type Range,
  useVirtualizer,
  type Virtualizer,
} from "@tanstack/react-virtual";
import type { ReactNode } from "react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLinkableChannels } from "../../../api/channelLinks";
import {
  hasOpened,
  jumpTo as jumpViewTo,
  jumpToLatest as jumpViewToLatest,
  landed,
  leftBottom,
  loadNewer,
  loadOlder,
  readStatus,
  readView,
  setAtBottom,
  useChannelItems,
  useThreadItems,
  useView,
  useViewStatus,
} from "../../../api/channelLog";
import { useChannelRecord, usePeople } from "../../../api/dms";
import { useChannelGroups } from "../../../api/groups";
import { useInstanceStatus, useMe, useSpaces } from "../../../api/queries";
import { toggleReaction } from "../../../api/reactions";
import { historyRetentionNote } from "../../../api/retention";
import { messagePath, shareUrl, threadPath } from "../../../api/shareLinks";
import { GalleryMedia, galleryMedia } from "../../../components/Attachments";
import { EmojiPicker } from "../../../components/EmojiPicker";
import { EditEvent } from "../../../components/EventForm/EditEvent";
import { GroupCard } from "../../../components/GroupCard";
import { UserCard } from "../../../components/UserCard";
import { blockView, isHidden } from "../../../core/blocks";
import { eventNews } from "../../../core/eventLines";
import { firstNewMessageId } from "../../../core/grouping";
import { mentionMembers } from "../../../core/mentions";
import {
  canDeleteAnyMessage,
  canManageChannels,
  canReportMessage,
} from "../../../core/permissions";
import { pollPermissions } from "../../../core/polls";
import { mayDeleteReminder } from "../../../core/reminders";
import { withoutHiddenSystemRows } from "../../../core/systemMessages";
import type { Message } from "../../../gen/stoop/chat/v1/message_pb";
import { openSidePanel, useSidePanelStore } from "../../../stores/sidePanel";
import { MessageRow } from "../MessageRow";
import { ReportMessageModal } from "../ReportMessageModal";
import { BlockedRow } from "./BlockedRow";
import {
  type Bottom,
  bottomAfter,
  type Cause,
  isNear,
  owesFollow,
  type Reading,
  type Said,
  saidOf,
  sentToEnd,
  shouldTell,
} from "./bottom";
import { EventLineRow } from "./EventLineRow";
import { EventRow } from "./EventRow";
import {
  type Anchor,
  anchorMoved,
  arrived,
  type Edges,
  EMPTY,
  edgesReached,
  emptyLanding,
  newestChange,
} from "./edges";
import {
  estimateSize,
  indexOfMessage,
  indexOfNewLine,
  isOwnPost,
  listItems,
} from "./items";
import { ListHead } from "./ListHead";
import { MessageSkeleton } from "./MessageSkeleton";
import { PollRow } from "./PollRow";
import { ReminderRow } from "./ReminderRow";
import { SystemRow } from "./SystemRow";
import { useBlockedRows } from "./useBlockedRows";
import { useRowHandlers } from "./useRowHandlers";

// Rows rendered beyond the visible ones at each end, so a scroll has
// something to show before the next render.
const OVERSCAN = 8;
// How far a channel's list runs on behind the composer's box
// (styles/history.css keeps the same number).
const UNDER_COMPOSER = 12;
// A landing on a row is at rest after this many frames with no change.
const LANDED_FRAMES = 3;
// Within this many rows of the view's end, the next page is asked for.
const EDGE_LEAD = 4;
const NO_MESSAGES: Message[] = [];
// Arrivals followed that the pill keeps in mind (followedArrivals).
const FOLLOWED_KEPT = 50;

// A view's rows, virtualised: only the rows near the viewport are in the
// DOM, positioned by the virtualiser from measured heights, inside a body
// the height of the whole view. The rows come from the channel log
// (api/channelLog.ts): the channel's view, or with a threadRoot that
// thread's. docs/architecture/web.md → The message list.
export function MessageList({
  spaceId,
  channelId,
  channelName,
  channelLabel,
  dm = false,
  group = false,
  notes = false,
  newAfterId,
  jumpTarget,
  jumpVisit = 0,
  jumpQuiet = false,
  onJumped,
  dividerLanded = false,
  onDividerLanded,
  editingId,
  onEdit,
  onReply,
  threadRoot,
  threadsAllowed = false,
  readOnly = false,
}: {
  spaceId: string;
  channelId: string;
  // As it reads in a sentence: "#general", a private channel's bare name,
  // or for a direct message the other person.
  channelName: string;
  // The same for where an icon fits; channelName when absent.
  channelLabel?: ReactNode;
  dm?: boolean;
  // A conversation named by a title, not one person's handle: a group,
  // and the reader's own notes.
  group?: boolean;
  // The reader's own notes: a conversation with nobody else in it.
  notes?: boolean;
  // Messages with an ID above this were unread when the channel opened;
  // "" means every message was (never opened before), null means the
  // snapshot isn't taken yet.
  newAfterId: string | null;
  // A message to scroll to and flash once it's in the view (deep link).
  jumpTarget?: string;
  // Which following of a link this is: the same target lands again when
  // it changes.
  jumpVisit?: number;
  // The jump keeps a place rather than following a link: no flash.
  jumpQuiet?: boolean;
  // The jump has landed (or found nothing), told once per link from the
  // list that made it, so a list mounted later does not jump again.
  onJumped?: () => void;
  // The "New messages" line was already landed on this visit, by an
  // earlier mount: draw it, but open at the bottom.
  dividerLanded?: boolean;
  onDividerLanded?: () => void;
  // The message open in the inline editor, if any.
  editingId: string | null;
  onEdit: (id: string | null) => void;
  onReply: (m: Message) => void;
  // Show this root's thread instead of the channel; the root sits above
  // the oldest reply once there is nothing older.
  threadRoot?: Message;
  // Messages here may start a thread (never in an announcement channel).
  threadsAllowed?: boolean;
  // Nothing here can be written to: a one-to-one conversation with someone
  // who deleted their account. No reacting, replying, editing or voting.
  readOnly?: boolean;
}) {
  const threadRootId = threadRoot?.id;
  const view = useMemo(
    () => ({ channelId, rootId: threadRootId }),
    [channelId, threadRootId],
  );
  const rowIdPrefix = threadRootId ? "thread-msg-" : "msg-";
  const openPanel = useSidePanelStore((state) => state.open);
  const openThread =
    openPanel?.kind === "thread" && openPanel.params.channelId === channelId
      ? openPanel.params.rootId
      : undefined;
  const { data: spacesForPerms } = useSpaces();
  const spaceForPerms = spacesForPerms?.find((space) => space.id === spaceId);
  // The permalink each message offers to copy. An ordinary https:// link,
  // on the server's public address when it has one (api/shareLinks.ts).
  const { data: instanceStatus } = useInstanceStatus();
  const retentionNote = historyRetentionNote(
    instanceStatus?.messageRetentionDays ?? 0,
  );
  const linkOrigin = instanceStatus?.publicUrl;
  const rows = useRowHandlers(spaceId, channelId);
  const { data: me } = useMe();
  const members = usePeople(spaceId, channelId);
  const membersById = useMemo(() => mentionMembers(members), [members]);
  const groups = useChannelGroups(spaceId, channelId);
  const linkable = useLinkableChannels(spaceId, channelId);

  // What the view shows, oldest first. A thread's items lead with its
  // root when the log holds it; the root is drawn on the head instead.
  const channelRows = useChannelItems(channelId);
  const threadRows = useThreadItems(channelId, threadRootId ?? "");
  // System rows of a kind this app does not know and that are quiet show
  // nothing, so they are left out here, before grouping.
  // Rows by people the reader blocked are placeholders, but for the ones
  // opened here. Until the block list has had its answer no message is
  // drawn, as before the first page: theirs would show meanwhile.
  const blocks = useBlockedRows(!dm, rowIdPrefix);
  const messages = useMemo(() => {
    if (!blocks.loaded) return NO_MESSAGES;
    if (!threadRootId) return withoutHiddenSystemRows(channelRows);
    return withoutHiddenSystemRows(
      threadRows[0]?.id === threadRootId ? threadRows.slice(1) : threadRows,
    );
  }, [blocks.loaded, threadRootId, channelRows, threadRows]);
  const range = useView(channelId, threadRootId);
  const status = useViewStatus(view);
  // Before its first page a view says nothing about its edges: not at its
  // start, and live, so the pill waits for the page.
  const opened = hasOpened(range);
  const atStart = opened && !range?.hasOlder;
  const live = !opened || !range?.hasNewer;
  const rootShown = !!threadRoot && atStart;
  // The first unread message that isn't ours (our own sends are never "new").
  const firstNewId = firstNewMessageId(messages, newAfterId, me?.id);
  const items = useMemo(
    () =>
      listItems({
        messages,
        firstNewId,
        inThread: !!threadRootId,
        rootShownId: rootShown ? threadRootId : undefined,
        blocked: blocks.blocked,
        opened: blocks.opened,
      }),
    [
      messages,
      firstNewId,
      threadRootId,
      rootShown,
      blocks.blocked,
      blocks.opened,
    ],
  );
  // What decides whether a start line's Join shows: the card and the
  // change lines, for each event the view holds.
  const news = useMemo(() => eventNews(messages), [messages]);
  // For the handlers rows keep across renders, and the edge check.
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  // The row being edited: the head's index when a thread's root is edited
  // there, -1 when nothing is or the window doesn't hold it.
  const editingIndex = editingId ? indexOfMessage(items, editingId) : -1;

  const listRef = useRef<HTMLDivElement>(null);
  const landedOnce = useRef(false);
  const edges = useRef<Edges>({ older: false, newer: false });
  const anchor = useRef<Anchor | null>(null);
  // The arrivals followed to the end as they came, newest last, a few
  // dozen at most: what the pill may still owe (notRead, below).
  const followedArrivals = useRef<string[]>([]);
  const liveRef = useRef(live);
  liveRef.current = live;

  // Whether the list follows its end, and whether it is there (bottom.ts):
  // following, arrivals and rows growing at the end are scrolled to and
  // the pill hides; while it doesn't — or the window isn't live — arrivals
  // count up on the "Jump to latest" pill instead. Whether it is at the
  // bottom is what the reads go by, held on the view's status
  // (channelLogStore setAtBottom) from the first landing on. Read on every
  // scroll, every commit, every change of the list's or its rows' size,
  // and once a landing has put the view somewhere.
  const [following, setFollowing] = useState(true);
  const [unseen, setUnseen] = useState(0);
  // The system rows whose list of people is unfolded, by message id. Held
  // here, not in the row: a row unmounts when it leaves the window, and
  // the list remembers its unfolded height, so a row coming back must
  // come back unfolded or the view jumps.
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const toggleFold = useCallback((messageId: string) => {
    setUnfolded((was) => {
      const next = new Set(was);
      if (!next.delete(messageId)) next.add(messageId);
      return next;
    });
  }, []);
  // The same, at once, for the layout effects; following before the first
  // landing, which follows the first rows wherever it lands.
  const bottom = useRef<Bottom>(sentToEnd({ gap: 0, top: 0 }));
  // This list, as the one that last said where the view is.
  const [thisList] = useState(() => ({}));
  const bodyRef = useRef<HTMLDivElement>(null);
  // What this list last told the view's status.
  const told = useRef<Said | undefined>(undefined);
  // The height of all the rows by the virtualiser's account, set below,
  // and the one the body was last drawn with.
  const totalSize = useRef<(() => number) | null>(null);
  // The message at the middle of the list, set below.
  const middleRow = useRef<(() => string | undefined) | null>(null);
  // Where the list of this view before this one was, away from its
  // bottom (ViewStatus.place): this one's first rows land there.
  const [keptPlace] = useState(() => readStatus(view).place);
  // A landing on a row that has yet to come to rest: where the list
  // stood at the last frame, and for how many frames it has stood there.
  const landing = useRef<{ at: string; still: number } | null>(null);
  // The frame its settling waits for, if one is queued.
  const settleFrame = useRef<number | null>(null);
  const renderedTotal = useRef(0);
  const drawnTotal = useRef(0);
  const noteBottom = useCallback(
    (cause: Cause) => {
      const list = listRef.current;
      if (!list) return;
      const read = (): Reading => ({
        gap: list.scrollHeight - list.scrollTop - list.clientHeight,
        top: list.scrollTop,
        // The end of a range that stops short of the newest message is a
        // page's skeleton, not the bottom: a reader resting on it would
        // start following, and be taken to the newest once the last page
        // landed.
        footShown:
          liveRef.current &&
          !!bodyRef.current?.querySelector(".message-list-foot"),
      });
      // The rows a commit mounts are measured as they mount, but the
      // height they give the body reaches the document only on the render
      // after. Until then the end is where the estimates put it, which for
      // a few tall rows under a landing is within reach when the real end
      // is far below: a reading taken now would start following, the next
      // would scroll to the end, and the channel would be read. So nothing
      // is taken from such a reading, which the render after replaces; a
      // landing on a row still ends following, and is near only when a
      // reading the document has caught up with says so.
      // As numbers: a height of a million pixels or more reads back
      // from the element's style in another notation.
      const behind =
        !!totalSize.current && totalSize.current() !== drawnTotal.current;
      // Nor while a landing on a row is still settling. The rows it
      // brought in above the view are measured after its scroll, and those
      // shorter than their estimates take their height off the body at
      // once, while the virtualiser puts the row back in place a frame
      // later: in between the end reads that much nearer than it is (96px
      // for a screen of one-line rows), which near a short unread run is
      // within reach, and the channel was read. So a landing on a row is
      // never near by its own reading, and no reading is taken until the
      // list has come to rest (settleLanding, below), which reads then.
      if (cause === "toEnd") landing.current = null;
      if ((behind || landing.current) && cause === "seen") return;
      const reading =
        cause === "toRow" ? { ...read(), footShown: false } : read();
      const next = bottomAfter(bottom.current, reading, cause);
      bottom.current = next;
      // Not before the first landing (the list renders at its top first),
      // nor while a landing or a page's anchor is to put the view
      // somewhere, nor short of the newest row: then on to the end, which
      // reads again when its scroll arrives, so a catch-up's rows or a
      // tall one are followed all the way, whatever their estimates were.
      const settled =
        landedOnce.current && !readStatus(view).landOn && !anchor.current;
      if (settled && liveRef.current && owesFollow(next, reading)) {
        list.scrollTop = list.scrollHeight;
        bottom.current = sentToEnd(read());
      }
      // Told when this list's reading changed, or the status was cleared
      // under it (shouldTell): this runs after every commit, and two lists
      // of one view must not take turns.
      // Following through the gap between an arrival and the follow
      // scroll reaching the end, which reads again when it gets there.
      const said = saidOf(
        isNear(reading),
        settled && liveRef.current && next.following,
      );
      // With the row at its middle while it is away from the bottom,
      // for the next list of the view to land on (ViewStatus.place).
      const place = said.atBottom ? undefined : middleRow.current?.();
      const status = readStatus(view);
      if (
        landedOnce.current &&
        (shouldTell(said, told.current, status, thisList) ||
          (status.atBottomBy === thisList && status.place !== place))
      ) {
        told.current = said;
        setAtBottom(view, said.atBottom, thisList, said.atEnd, place);
      }
      // Not from a landing on a row's own reading, which is never near:
      // one that is at the bottom would show the pill until it settles.
      if (landing.current) return;
      setFollowing(next.following);
      if (next.following) setUnseen(0);
    },
    [view, thisList],
  );
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const scrolled = () => noteBottom("seen");
    list.addEventListener("scroll", scrolled, { passive: true });
    // The list's height (the window, the composer) and the rows' (an
    // image or a preview arriving) change with no scroll event.
    const resized = new ResizeObserver(() => noteBottom("seen"));
    resized.observe(list);
    if (bodyRef.current) resized.observe(bodyRef.current);
    return () => {
      list.removeEventListener("scroll", scrolled);
      resized.disconnect();
    };
  }, [noteBottom]);
  // Before the reading below, which compares with it.
  useLayoutEffect(() => {
    drawnTotal.current = renderedTotal.current;
  });
  // And after every commit: rows arrive, mount and measure with no scroll.
  useLayoutEffect(() => noteBottom("seen"));
  // A list that goes no longer says where the view is, unless another
  // list of the view has said since: this cleanup runs after the effects
  // of a list mounted in the same commit, which may have landed already.
  useEffect(() => () => leftBottom(view, thisList), [view, thisList]);

  // Edge loading: the next page is asked for when the rows on screen come
  // within EDGE_LEAD of the window's end. The one rule, run on each of the
  // virtualiser's changes and once a landing has put the view somewhere.
  // It waits for the first landing, or opening a channel (rendered at its
  // top before it lands at the bottom) would page straight back. Before a
  // page is asked for we note where the edge's message sits on screen;
  // once the window has changed we put it back there, so neither prepends
  // nor pruning move the view.
  // Where a row sits on screen, by the virtualiser's account rather than
  // the document's. The rows a commit mounts are measured as they mount,
  // before its effects run, but the positions those measurements give
  // reach the document only on the render after: a top read from the
  // element then is a measurement stale (the "New messages" line above a
  // landing's first row, taller than its estimate). getTotalSize brings
  // the measurements up to date before the offset is read.
  const rowTop = useCallback(
    (instance: Virtualizer<HTMLDivElement, HTMLDivElement>, id: string) => {
      const list = listRef.current;
      const index = indexOfMessage(itemsRef.current, id);
      if (!list || index < 0) return undefined;
      instance.getTotalSize();
      const start = instance.measurementsCache[index]?.start;
      if (start === undefined) return undefined;
      return list.getBoundingClientRect().top + start - list.scrollTop;
    },
    [],
  );

  const checkEdges = useCallback(
    (instance: Virtualizer<HTMLDivElement, HTMLDivElement>) => {
      const settle = settling.current;
      if (settle && (instance.scrollOffset ?? 0) !== settle.from)
        settle.rendered = true;
      const list = listRef.current;
      if (!landedOnce.current || !list) return;
      // Not while a replaced range has yet to land: a row measured as it
      // mounts reports before the landing scroll, from wherever the view was.
      if (readStatus(view).landOn) return;
      // From the element's own scroll position, which a scroll command sets
      // at once; the virtualiser's range may still describe where the view
      // was before a landing when a measurement reports.
      const first = instance.getVirtualItemForOffset(list.scrollTop);
      const last = instance.getVirtualItemForOffset(
        list.scrollTop + list.clientHeight,
      );
      const reached = edgesReached(
        first && last
          ? { startIndex: first.index, endIndex: last.index }
          : null,
        instance.options.count,
        EDGE_LEAD,
      );
      const before = edges.current;
      edges.current = reached;
      // The anchor is noted only for a page that will be asked for, and
      // dropped if it brings nothing: one left over would put the view
      // back at a stale position on the next change (an arrival). Not
      // while one is pending: its page has landed before the layout
      // effect puts the view back, and a row measured as it mounts
      // reports in between, from where the view was — at the edge, which
      // would ask for a further page from there and take the anchor.
      const held = readView(view);
      if (
        !held ||
        !hasOpened(held) ||
        readStatus(view).loading ||
        anchor.current
      )
        return;
      const page = (
        edge: Anchor["edge"],
        id: string | undefined,
        load: typeof loadOlder,
      ) => {
        const top = id ? rowTop(instance, id) : undefined;
        anchor.current = id && top !== undefined ? { edge, id, top } : null;
        void load(view).then((brought) => {
          if (brought === 0) anchor.current = null;
        });
      };
      const rows = messagesRef.current;
      if (reached.older && !before.older && held.hasOlder) {
        page("older", rows[0]?.id, loadOlder);
      } else if (reached.newer && !before.newer && held.hasNewer) {
        page("newer", rows[rows.length - 1]?.id, loadNewer);
      }
    },
    [view, rowTop],
  );

  // The virtualiser. Rows are keyed by message, so a page prepended keeps
  // every measured height.
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: items.length,
    getScrollElement: () => listRef.current,
    estimateSize: useCallback(
      (index: number) => estimateSize(items[index]),
      [items],
    ),
    getItemKey: useCallback((index: number) => items[index].key, [items]),
    overscan: OVERSCAN,
    // A channel's list runs on behind its composer, so a row scrolled to
    // stops short of that. A thread's ends above its composer.
    scrollPaddingEnd: threadRootId ? 0 : UNDER_COMPOSER,
    // The edited row stays mounted wherever the view is: the editor holds
    // the draft, which unmounting beyond the overscan would lose.
    rangeExtractor: useCallback(
      (range: Range) => {
        const indexes = defaultRangeExtractor(range);
        if (editingIndex < 0 || indexes.includes(editingIndex)) return indexes;
        return [...indexes, editingIndex].sort((left, right) => left - right);
      },
      [editingIndex],
    ),
    onChange: checkEdges,
  });
  // The row a page's landing pinned, for the one render its scroll
  // raises: the rows it mounts above the pinned row measure for the first
  // time and move the view with them, in view or not, so the pinned row
  // stays put. The virtualiser's own rule only counts rows above the
  // viewport, and the head's height leaves room for a few of the page's
  // rows between the viewport's top and the pinned row. Held longer, it
  // would move the view under a reader scrolling up into the page: once
  // the virtualiser has seen the scroll leave the offset the landing
  // found (rendered), the next commit, which mounts the rows there, is
  // the last it serves. Nothing, otherwise.
  const settling = useRef<{
    index: number;
    from: number;
    rendered: boolean;
  } | null>(null);
  useLayoutEffect(() => {
    if (settling.current?.rendered) settling.current = null;
  });
  // A row measured again, taller or shorter than it was (an image arriving,
  // a preview): the view keeps its place when the row is above it, and
  // stays at the bottom when it is there. A row's first measurement keeps
  // the virtualiser's rule — the rows a landing is still settling over
  // must not each move the view — and, while a landing settles, the
  // pinned row's. Not while scrolling up, where rows settling above would
  // cascade — except for the head, which changes when the beginning is
  // reached, which is where an upward scroll ends. That change is a
  // shrink (skeleton rows to the marker) and may happen in view: the view
  // moves with it so the rows under it stay put, as far as the top
  // allows. A head that grows in view (a thread's root gaining a preview,
  // the first-run card filling in) is being read, and stays where it is.
  totalSize.current = () => virtualizer.getTotalSize();
  middleRow.current = () => {
    const list = listRef.current;
    if (!list) return undefined;
    const middle = virtualizer.getVirtualItemForOffset(
      list.scrollTop + list.clientHeight / 2,
    );
    // The message there, or the next one down past a day or New line.
    const from = itemsRef.current.slice(middle?.index ?? 0);
    for (const item of from) if ("message" in item) return item.message.id;
    return undefined;
  };
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (
    item,
    delta,
    instance,
  ) => {
    const offset = instance.scrollOffset ?? 0;
    if (!instance.itemSizeCache.has(item.key))
      return (
        item.start < offset || item.index < (settling.current?.index ?? -1)
      );
    if (liveRef.current && bottom.current.following) return true;
    if (item.index === 0 && delta < 0) return offset > 0;
    return (
      item.end <= offset &&
      (item.index === 0 || instance.scrollDirection !== "backward")
    );
  };
  // After a landing's scroll command, which sets the element's position at
  // once: the bottom and the edges are read from where it put the view.
  // Nothing else would read them when it left scrollTop where it was — a
  // reader with the whole newest page unread lands on the "New messages"
  // line, the window's first row, at the top the list rendered at: no
  // scroll event, and the rows were measured before the landing — and no
  // scroll up from the top raises one either.
  const landedAt = useCallback(
    (cause: Cause) => {
      landedOnce.current = true;
      noteBottom(cause);
      checkEdges(virtualizer);
    },
    [virtualizer, noteBottom, checkEdges],
  );
  const scrollToBottom = useCallback(() => {
    virtualizer.scrollToEnd();
    landedAt("toEnd");
  }, [virtualizer, landedAt]);
  // A landing on a row has come to rest once neither the scroll nor the
  // rows' height has changed for a few frames: the virtualiser goes on
  // putting the row in place, frame by frame, while the rows it brought
  // in are measured. The bottom is read then, and not before (noteBottom).
  const settleLanding = useCallback(() => {
    settleFrame.current = null;
    const list = listRef.current;
    const held = landing.current;
    if (!list || !held) return;
    const at = `${list.scrollTop}/${virtualizer.getTotalSize()}`;
    if (at !== held.at) landing.current = { at, still: 0 };
    else held.still += 1;
    if (held.still >= LANDED_FRAMES) {
      landing.current = null;
      noteBottom("seen");
      return;
    }
    settleFrame.current = requestAnimationFrame(settleLanding);
  }, [virtualizer, noteBottom]);
  // The frame goes with the list. Mounted again with a landing still to
  // settle (a development build runs each effect twice), the loop starts
  // again: nothing else would, and no bottom would be read.
  useEffect(() => {
    if (landing.current && settleFrame.current === null)
      settleFrame.current = requestAnimationFrame(settleLanding);
    return () => {
      if (settleFrame.current !== null)
        cancelAnimationFrame(settleFrame.current);
      settleFrame.current = null;
    };
  }, [settleLanding]);
  const scrollToItem = useCallback(
    (index: number) => {
      virtualizer.scrollToIndex(index, { align: "center" });
      landing.current = { at: "", still: 0 };
      landedAt("toRow");
      // One loop at a time: a landing at the end may have ended the last
      // one with its frame still queued.
      if (settleFrame.current === null)
        settleFrame.current = requestAnimationFrame(settleLanding);
    },
    [virtualizer, landedAt, settleLanding],
  );

  // The row a jump landed on flashes once it is rendered: at once when it
  // already is (a jump may not render anything), else after the render
  // that brings it in.
  const pendingFlash = useRef<string | null>(null);
  // The message a quiet jump (jumpQuiet) is landing on, which must not
  // flash when it lands.
  const quietJump = useRef<string | null>(null);
  const flashPending = useCallback(() => {
    const id = pendingFlash.current;
    if (!id) return;
    const element = document.getElementById(`${rowIdPrefix}${id}`);
    if (!element) return;
    pendingFlash.current = null;
    flash(element);
  }, [rowIdPrefix]);
  useEffect(flashPending);

  // After every change to the rows, before it is painted. The edges start
  // over: the rows on screen keep their indexes when a page is appended,
  // so no range change would say the end is further off now. Then either
  // land where a jump asked, once that's rendered, or put the anchored row
  // back where it was on screen, from its measured offset among the rows.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs after every change to the rows
  useLayoutEffect(() => {
    edges.current = { older: false, newer: false };
    settling.current = null;
    const land = readStatus(view).landOn;
    if (land) {
      anchor.current = null;
      if (land === "bottom") {
        landed(view);
        scrollToBottom();
        return;
      }
      const index = indexOfMessage(items, land.id);
      if (index < 0) return;
      landed(view);
      scrollToItem(index);
      if (quietJump.current === land.id) quietJump.current = null;
      else pendingFlash.current = land.id;
      return;
    }
    const pinned = anchor.current;
    const list = listRef.current;
    if (!pinned || !list) return;
    // A change elsewhere while the page is still out (an arrival, an edit)
    // keeps the anchor for the page; its top follows any scroll since.
    if (!anchorMoved(pinned, messages)) {
      const top = rowTop(virtualizer, pinned.id);
      if (top !== undefined) pinned.top = top;
      return;
    }
    anchor.current = null;
    const index = indexOfMessage(items, pinned.id);
    // getTotalSize brings the measurements up to date with the rows
    // measured as this page mounted, before their offsets are read.
    virtualizer.getTotalSize();
    const start = virtualizer.measurementsCache[index]?.start;
    if (index < 0 || start === undefined) return;
    settling.current = {
      index,
      from: virtualizer.scrollOffset ?? 0,
      rendered: false,
    };
    // The body sits at the top of the scrolled content, so a row's top on
    // screen is the list's top plus its offset less the scroll. The scroll
    // event this raises is the virtualiser's cue to render the rows there
    // before the frame is painted.
    list.scrollTop = list.getBoundingClientRect().top + start - pinned.top;
  }, [items]);

  // A scroll while a page is out moves the pinned row on screen: the
  // landing keeps it where the scroll left it, not where the request
  // found it. Not the landing's own scroll, which clears the anchor
  // first; nor the virtualiser's adjustments, which move the row's offset
  // and the scroll alike.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const follow = () => {
      const pinned = anchor.current;
      if (!pinned) return;
      const top = rowTop(virtualizer, pinned.id);
      if (top !== undefined) pinned.top = top;
    };
    list.addEventListener("scroll", follow, { passive: true });
    return () => list.removeEventListener("scroll", follow);
  }, [virtualizer, rowTop]);

  // An edit beginning brings its row on screen: the composer's ArrowUp
  // picks the reader's last message wherever the view is.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on the start of an edit, not on the window changing
  useEffect(() => {
    if (editingIndex < 0) return;
    virtualizer.scrollToIndex(editingIndex, { align: "auto" });
  }, [editingId]);

  // Jump to a message and flash it. If the view doesn't hold it, one round
  // trip replaces the range with a page centred on it.
  // `onLanded` is told as soon as the jump has its answer, before a
  // thread it names opens over this list.
  const jumpTo = useCallback(
    async (id: string, onLanded?: () => void) => {
      const index = indexOfMessage(itemsRef.current, id);
      if (index >= 0) {
        scrollToItem(index);
        onLanded?.();
        if (quietJump.current === id) {
          quietJump.current = null;
          return true;
        }
        pendingFlash.current = id;
        flashPending();
        return true;
      }
      const { found, threadRootId: thread } = await jumpViewTo(view, id);
      onLanded?.();
      // A reply in a thread: the channel lands on its root, and the thread
      // opens at the reply.
      if (thread) {
        openSidePanel("thread", {
          spaceId,
          channelId,
          rootId: thread,
          focusId: id,
        });
      }
      return found;
    },
    [scrollToItem, flashPending, view, spaceId, channelId],
  );

  // A deep link: the jump brings the page around the message and lands on
  // it (the view was not opened on its newest page for it, useOpenView).
  // A message that isn't there (deleted, a bogus link) opens the newest
  // page instead. The param is then dropped so leaving and returning
  // opens the channel as usual.
  const navigate = useNavigate();
  const [jumped, setJumped] = useState<string | null>(null);
  const mounted = useRef(true);
  // This mount started a jump: its first page is the jump's to land,
  // whether or not the landing has been recorded (and the prop dropped)
  // by the time the rows commit.
  const jumping = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: fires once per link followed
  useEffect(() => {
    const visit = `${jumpVisit}:${jumpTarget}`;
    if (!jumpTarget || jumped === visit) return;
    setJumped(visit);
    jumping.current = true;
    quietJump.current = jumpQuiet ? jumpTarget : null;
    void jumpTo(jumpTarget, () => {
      if (mounted.current) onJumped?.();
    }).then(async (ok) => {
      if (ok) return;
      // Nothing landed, so nothing is left to keep from flashing.
      quietJump.current = null;
      await jumpViewToLatest(view);
      scrollToBottom();
    });
    // A thread's link was read by the side panel; only a channel's sits
    // in the address.
    // The page stays where it is (a channel, a conversation, or one
    // opened inside Activity, whose tab stays in the address).
    if (threadRootId) return;
    navigate({
      to: ".",
      search: (prev) => ({
        ...prev,
        m: undefined,
        t: undefined,
        at: undefined,
      }),
      replace: true,
    });
  }, [jumpTarget, jumpVisit]);

  const pendingNewer = range?.pendingNewer ?? 0;
  // Arrivals followed and shown read whose read never reached the server
  // (the reader left the bottom first, or it failed): once the ledger
  // has set the channel's marker back from the server (api/shownRead.ts),
  // they are past it, and away from the bottom the pill counts them with
  // what arrived since. A thread's line says it for a thread.
  const { channel: record } = useChannelRecord(spaceId, channelId);
  const marker = threadRootId ? undefined : record?.lastReadMessageId;
  const notRead =
    following || marker === undefined
      ? 0
      : followedArrivals.current.filter((id) => id > marker).length;
  const newCount = unseen + pendingNewer + notRead;
  const jumpToLatest = async () => {
    setUnseen(0);
    if (live) scrollToBottom();
    else await jumpViewToLatest(view);
  };

  // Land on the "New messages" line when there is one, else the bottom;
  // subsequent arrivals scroll to the bottom as before. A page or a jump
  // that replaces the range is neither an arrival nor a reason to move.
  const scrolledToDivider = useRef(dividerLanded);
  // The newest message seen, EMPTY once the view landed holding nothing
  // (edges.ts newestChange): undefined until the first page has landed.
  const seenNewest = useRef<string | undefined>(undefined);
  // Whether the range reached the newest message as of the last commit.
  const wasLive = useRef(live);
  // And how many had arrived past the range by then.
  const wasPending = useRef(0);

  // An empty view is at its bottom once its first page has come: with no
  // row to land on nothing else would say so, and the first message to
  // arrive would count unread before its own landing read it. Only a view
  // truly empty (landsEmpty): rows held back while the block list loads
  // are rows still to land on, maybe on their New line. The first message
  // into it is an arrival, followed to its end and read, not an opening.
  const landsEmpty = emptyLanding(opened, blocks.loaded, messages.length);
  useLayoutEffect(() => {
    if (landsEmpty && !landedOnce.current) {
      seenNewest.current = EMPTY;
      landedAt("toEnd");
    }
  }, [landsEmpty, landedAt]);

  const newest = messages[messages.length - 1];
  const newestId = newest?.id;
  const newestMine = isOwnPost(newest, me?.id);
  // biome-ignore lint/correctness/useExhaustiveDependencies: react to a message arriving at the end (not to history being prepended)
  useLayoutEffect(() => {
    // Nothing to land on yet (the first page is still out, or held back
    // for the block list): the first page is still to come. Nothing left
    // in a view that has landed (its last message deleted): what comes
    // next is an arrival.
    if (messages.length === 0) {
      seenNewest.current = landedOnce.current ? EMPTY : undefined;
      return;
    }
    const seen = seenNewest.current;
    const change = newestChange(seen, messages);
    seenNewest.current = newestId;
    if (change !== "first" && change !== "arrival") return;
    // Rows added at the end of a range that stopped short of the newest
    // are a newer page of history, its last page included, not messages
    // arriving: nothing to count on the pill, and no reason to move, even
    // when the page ends with one of the reader's own.
    if (change === "arrival" && !wasLive.current) {
      // The last page brings the rows of what arrived while the newest
      // was not loaded, which the range counted until now (pendingNewer):
      // the pill goes on counting them.
      const owed = wasPending.current;
      if (live && owed > 0) setUnseen((count) => count + owed);
      return;
    }
    const first = change === "first";
    // A deep link is landing instead.
    if (first && (jumpTarget || jumping.current)) return;
    // Land on the "New messages" line when opening. A divider appearing
    // with an arrival is not landed on: deep in history it must not move
    // the reader, and following, the arrival is followed to the end like
    // any other, so a tall one is not left centred on its line, no longer
    // followed and never read.
    const newLine = indexOfNewLine(items);
    if (newLine >= 0 && !scrolledToDivider.current && first) {
      scrolledToDivider.current = true;
      onDividerLanded?.();
      scrollToItem(newLine);
      return;
    }
    // A list taking over a view whose list before it was away from the
    // bottom lands where that one was: at the bottom it would read what
    // the reader had not reached.
    const kept = first && keptPlace ? indexOfMessage(items, keptPlace) : -1;
    if (kept >= 0) {
      scrollToItem(kept);
      return;
    }
    if (first || bottom.current.following || newestMine) {
      if (!first && seen !== undefined) {
        const followed = arrived(seen, messages)
          .filter((row) => !row.quiet && !isOwnPost(row, me?.id))
          .map((row) => row.id);
        followedArrivals.current = [
          ...followedArrivals.current,
          ...followed,
        ].slice(-FOLLOWED_KEPT);
      }
      scrollToBottom();
    } else if (seen !== undefined) {
      // A quiet row is nothing new to read, so the pill doesn't count it.
      const fresh = arrived(seen, messages).filter((row) => !row.quiet);
      if (fresh.length > 0) setUnseen((count) => count + fresh.length);
    }
  }, [newestId, firstNewId]);
  // After the effect above, so it sees the commit before's.
  useLayoutEffect(() => {
    wasLive.current = live;
    wasPending.current = pendingNewer;
  });

  // One message's row: in the timeline (positioned by the virtualiser),
  // and a thread's root on the head. shownBlocked for one by someone
  // blocked that the reader opened.
  const row = (
    message: Message,
    continued: boolean,
    shownBlocked: boolean,
    position?: { index: number; top: number },
  ) => (
    <MessageRow
      key={message.id}
      message={message}
      continued={continued}
      onHide={shownBlocked ? blocks.hide : undefined}
      index={position?.index}
      top={position?.top}
      measure={position ? virtualizer.measureElement : undefined}
      spaceId={spaceId}
      link={shareUrl(
        threadRootId && message.id !== threadRootId
          ? threadPath(spaceId, channelId, threadRootId, message.id)
          : messagePath(spaceId, channelId, message.id),
        linkOrigin,
      )}
      mine={me?.id === message.author?.id}
      canDelete={
        me?.id === message.author?.id ||
        (!!spaceForPerms && canDeleteAnyMessage(spaceForPerms))
      }
      canPin={
        !threadRootId &&
        !message.threadRootId &&
        !!spaceForPerms &&
        canManageChannels(spaceForPerms)
      }
      editing={editingId === message.id}
      members={membersById}
      groups={groups}
      channels={linkable}
      myUserId={me?.id}
      threadOpen={!threadRootId && openThread === message.id}
      canStartThread={threadsAllowed && !message.threadRootId}
      readOnly={readOnly}
      withDay={!!threadRootId}
      rowIdPrefix={rowIdPrefix}
      onJumpTo={jumpTo}
      onCard={rows.showCard}
      onGroup={rows.showGroup}
      onReact={rows.showPicker}
      onReply={onReply}
      onEdit={onEdit}
      onDelete={rows.remove}
      onDismissPreview={rows.dismissPreview}
      onTogglePin={rows.togglePin}
      onThread={threadRootId ? undefined : rows.openThreadOf}
      onOpenOrigin={
        threadRootId || !message.threadRootId ? undefined : rows.openOrigin
      }
      onReport={
        canReportMessage(message, me, { spaceId }) ? rows.report : undefined
      }
      alsoSentTo={
        threadRootId && message.inChannel && message.id !== threadRootId
          ? dm
            ? "the conversation"
            : (channelLabel ?? channelName)
          : undefined
      }
    />
  );

  // A thread's root on the head, when its author is blocked.
  const rootView = threadRoot
    ? blockView(threadRoot, blocks.blocked, blocks.opened)
    : undefined;

  // What the preview pages through: not a hidden row's attachments.
  const media = useMemo(
    () =>
      galleryMedia(
        (rootShown && threadRoot ? [threadRoot, ...messages] : messages).filter(
          (message) => !isHidden(message, blocks.blocked, blocks.opened),
        ),
      ),
    [messages, threadRoot, rootShown, blocks.blocked, blocks.opened],
  );

  // What the body is drawn with, for the bottom's readings (noteBottom).
  renderedTotal.current = virtualizer.getTotalSize();
  return (
    <GalleryMedia.Provider value={media}>
      <div className="message-list-wrap">
        {/* data-rows and data-oldest say what the view holds; the DOM
        holds only the rows near the viewport. */}
        <div
          className="message-list"
          ref={listRef}
          data-rows={messages.length}
          data-oldest={messages[0]?.id}
        >
          <div
            ref={bodyRef}
            className="message-list-body"
            style={{ height: renderedTotal.current }}
          >
            {virtualizer.getVirtualItems().map((virtualRow) => {
              const item = items[virtualRow.index];
              const position = {
                index: virtualRow.index,
                top: virtualRow.start,
              };
              switch (item.kind) {
                case "head":
                  return (
                    <ListHead
                      key={item.key}
                      {...position}
                      measure={virtualizer.measureElement}
                      atStart={atStart}
                      loading={status.loading}
                      threadRoot={threadRoot}
                      rootRow={
                        threadRoot &&
                        blocks.loaded &&
                        (rootView === "hidden" ? (
                          <BlockedRow
                            message={threadRoot}
                            rowIdPrefix={rowIdPrefix}
                            onShow={blocks.show}
                          />
                        ) : (
                          row(threadRoot, false, rootView === "opened")
                        ))
                      }
                      replyCount={
                        threadRoot?.thread?.replyCount ?? messages.length
                      }
                      channelId={channelId}
                      channelName={channelName}
                      channelLabel={channelLabel}
                      dm={dm}
                      group={group}
                      notes={notes}
                      retentionNote={retentionNote}
                    />
                  );
                case "foot":
                  // The view's newer edge: pages forward while the range
                  // isn't live, and closes the list with its padding.
                  return (
                    <div
                      key={item.key}
                      className="message-list-foot history-foot"
                      data-index={position.index}
                      data-live={live}
                      ref={virtualizer.measureElement}
                      style={{ top: position.top }}
                    >
                      {!live && (
                        <MessageSkeleton
                          edge="newer"
                          loading={status.loading}
                        />
                      )}
                    </div>
                  );
                case "day":
                  return (
                    <div
                      key={item.key}
                      className="day-divider eyebrow"
                      data-index={position.index}
                      ref={virtualizer.measureElement}
                      style={{ top: position.top }}
                    >
                      <span>{item.label}</span>
                    </div>
                  );
                case "new":
                  return (
                    <div
                      key={item.key}
                      className={`new-divider eyebrow${item.startsDay ? " starts-day" : ""}`}
                      data-index={position.index}
                      ref={virtualizer.measureElement}
                      style={{ top: position.top }}
                    >
                      <span>{item.label}</span>
                    </div>
                  );
                case "message":
                  return row(
                    item.message,
                    item.continued,
                    item.blocked,
                    position,
                  );
                case "blocked":
                  return (
                    <BlockedRow
                      key={item.key}
                      message={item.message}
                      {...position}
                      measure={virtualizer.measureElement}
                      threadOpen={
                        !threadRootId && openThread === item.message.id
                      }
                      rowIdPrefix={rowIdPrefix}
                      onShow={blocks.show}
                      onThread={threadRootId ? undefined : rows.openThreadOf}
                    />
                  );
                case "poll": {
                  const may = pollPermissions({
                    message: item.message,
                    myUserId: me?.id,
                    inSpace: !!spaceForPerms,
                    canModerate:
                      !!spaceForPerms && canDeleteAnyMessage(spaceForPerms),
                    canPin:
                      !threadRootId &&
                      !!spaceForPerms &&
                      canManageChannels(spaceForPerms),
                  });
                  return (
                    <PollRow
                      key={item.key}
                      message={item.message}
                      {...position}
                      measure={virtualizer.measureElement}
                      link={shareUrl(
                        messagePath(spaceId, channelId, item.message.id),
                        linkOrigin,
                      )}
                      myUserId={me?.id}
                      members={membersById}
                      canClose={may.close && !readOnly}
                      readOnly={readOnly}
                      canDelete={may.delete}
                      canPin={may.pin}
                      rowIdPrefix={rowIdPrefix}
                      onCard={rows.showCard}
                      onDelete={rows.removePoll}
                      onTogglePin={rows.togglePin}
                      onReport={
                        canReportMessage(item.message, me, { spaceId })
                          ? rows.report
                          : undefined
                      }
                      onHide={item.blocked ? blocks.hide : undefined}
                    />
                  );
                }
                case "event":
                  return (
                    <EventRow
                      key={item.key}
                      message={item.message}
                      {...position}
                      measure={virtualizer.measureElement}
                      spaceId={spaceId}
                      link={shareUrl(
                        messagePath(spaceId, channelId, item.message.id),
                        linkOrigin,
                      )}
                      myUserId={me?.id}
                      members={membersById}
                      canPin={
                        !threadRootId &&
                        !!spaceForPerms &&
                        canManageChannels(spaceForPerms)
                      }
                      canModerate={
                        !!spaceForPerms && canDeleteAnyMessage(spaceForPerms)
                      }
                      rowIdPrefix={rowIdPrefix}
                      onCard={rows.showCard}
                      onTogglePin={rows.togglePin}
                      onEdit={rows.editEvent}
                      onCancel={rows.cancelEvent}
                      onDelete={rows.removeEvent}
                      onReport={
                        canReportMessage(item.message, me, { spaceId })
                          ? rows.report
                          : undefined
                      }
                      onHide={item.blocked ? blocks.hide : undefined}
                    />
                  );
                case "system":
                  return (
                    <SystemRow
                      key={item.key}
                      message={item.message}
                      {...position}
                      measure={virtualizer.measureElement}
                      members={membersById}
                      canDelete={
                        !!spaceForPerms && canDeleteAnyMessage(spaceForPerms)
                      }
                      withDay={!!threadRootId}
                      rowIdPrefix={rowIdPrefix}
                      onCard={rows.showCard}
                      onDelete={rows.removeSystem}
                      onJumpTo={jumpTo}
                      unfolded={unfolded.has(item.message.id)}
                      onToggleFold={toggleFold}
                    />
                  );
                case "eventLine":
                  return (
                    <EventLineRow
                      key={item.key}
                      message={item.message}
                      {...position}
                      measure={virtualizer.measureElement}
                      spaceId={spaceId}
                      members={membersById}
                      news={
                        item.message.reference &&
                        news.get(item.message.reference.messageId)
                      }
                      canDelete={
                        !!spaceForPerms && canDeleteAnyMessage(spaceForPerms)
                      }
                      withDay={!!threadRootId}
                      rowIdPrefix={rowIdPrefix}
                      onCard={rows.showCard}
                      onDelete={rows.removeSystem}
                      onJumpTo={jumpTo}
                    />
                  );
                case "reminder":
                  return (
                    <ReminderRow
                      key={item.key}
                      message={item.message}
                      {...position}
                      measure={virtualizer.measureElement}
                      members={membersById}
                      groups={groups}
                      channels={linkable}
                      myUserId={me?.id}
                      fresh={newAfterId !== null && item.key > newAfterId}
                      canDelete={mayDeleteReminder({
                        message: item.message,
                        myUserId: me?.id,
                        inSpace: !!spaceForPerms,
                        canModerate:
                          !!spaceForPerms && canDeleteAnyMessage(spaceForPerms),
                      })}
                      withDay={!!threadRootId}
                      rowIdPrefix={rowIdPrefix}
                      onCard={rows.showCard}
                      onGroup={rows.showGroup}
                      onDelete={rows.removeReminder}
                      onHide={item.blocked ? blocks.hide : undefined}
                    />
                  );
                default:
                  return null;
              }
            })}
          </div>
          {(!following || !live) && (
            <button
              type="button"
              className={`jump-latest ${newCount > 0 ? "unseen" : ""}`}
              onClick={jumpToLatest}
            >
              {newCount > 0
                ? `${newCount} new message${newCount === 1 ? "" : "s"} ↓`
                : "Jump to latest ↓"}
            </button>
          )}
          {rows.card && (
            <UserCard
              spaceId={spaceId}
              userId={rows.card.userId}
              anchor={rows.card.anchor}
              onClose={() => rows.setCard(null)}
            />
          )}
          {rows.groupCard && (
            <GroupCard
              spaceId={spaceId}
              group={rows.groupCard.group}
              anchor={rows.groupCard.anchor}
              onClose={() => rows.setGroupCard(null)}
            />
          )}
          {rows.picker && (
            <EmojiPicker
              at={{ below: rows.picker.anchor }}
              label="Add reaction"
              onPick={(emoji) =>
                me &&
                rows.picker &&
                toggleReaction(rows.picker.message, emoji, me.id)
              }
              onClose={() => rows.setPicker(null)}
            />
          )}
          {rows.editingEvent && (
            <EditEvent
              message={rows.editingEvent}
              spaceId={spaceId}
              onClose={() => rows.setEditingEvent(null)}
            />
          )}
          {rows.reporting && (
            <ReportMessageModal
              message={rows.reporting}
              members={membersById}
              spaceName={spaceForPerms?.name || "this space"}
              onClose={() => rows.setReporting(null)}
            />
          )}
        </div>
      </div>
    </GalleryMedia.Provider>
  );
}

// Flash a row the view has been brought to.
function flash(element: HTMLElement) {
  // An open thread's root is highlighted already.
  if (element.classList.contains("thread-open")) return;
  element.classList.add("flash");
  setTimeout(() => element.classList.remove("flash"), 1500);
}
