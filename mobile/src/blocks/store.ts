import type { MessageAuthor } from "@stoop/gen/stoop/chat/v1/message_pb";

// Who this account has blocked on each signed-in server, held outside
// React so any screen can read it without asking the server again:
//
// - A server's list is asked for when it is signed in to, on every
//   Ready of its socket (a block made on another device arrives that
//   way; no event says one) and whenever a screen asks.
// - A load that fails keeps what was held; the next one tries again.
// - A block or an unblock made in this app is noted at once: a blocked
//   person's row goes first in the list and an unblocked person's
//   leaves it. A list that has never loaded has no rows to add to, so
//   there only the ID is held. Either way the list is asked for again,
//   and the server's answer takes the place of what was noted.
// - Only the latest load asked of a server counts, and noting a block
//   or an unblock makes every load already out an older one, so an
//   answer from before the change never puts the old state back.

// One server's list as it is held now. The same object until it changes.
export type BlockList = {
  // The people blocked, newest block first as the server lists them;
  // undefined until a load has answered.
  people: readonly MessageAuthor[] | undefined;
  // Everyone blocked, by ID: the people above, and anyone blocked in
  // this app while the list had still to load. The same set while it
  // holds the same IDs.
  ids: ReadonlySet<string>;
  // What the latest load failed with, for a screen to tell a sign-in
  // that has ended from a server out of reach; undefined when it did
  // not fail, and from the moment the next one starts.
  failure: unknown;
};

export type BlocksDeps = {
  // ListBlockedUsers on one server.
  list: (serverId: string) => Promise<MessageAuthor[]>;
};

export type BlocksStore = {
  subscribe: (listener: () => void) => () => void;
  // A server's list; for one never asked about, nothing known.
  get: (serverId: string) => BlockList;
  // Asks the server for its list. Settles once the answer is in, taken
  // or not; never rejects.
  load: (serverId: string) => Promise<void>;
  // The server has taken a block or an unblock made in this app. A
  // block is told with the person's row, as the list would have it.
  noteBlocked: (serverId: string, person: MessageAuthor) => void;
  noteUnblocked: (serverId: string, userId: string) => void;
  // A server's session is gone.
  forget: (serverId: string) => void;
};

const NO_IDS: ReadonlySet<string> = new Set();
const NOTHING_KNOWN: BlockList = { people: undefined, ids: NO_IDS, failure: undefined };

function sameIds(held: ReadonlySet<string>, next: ReadonlySet<string>): boolean {
  if (held.size !== next.size) return false;
  for (const id of next) if (!held.has(id)) return false;
  return true;
}

export function blocksStore({ list }: BlocksDeps): BlocksStore {
  const lists = new Map<string, BlockList>();
  // By server: the people blocked in this app since the list last
  // answered, whom its next answer will have.
  const awaited = new Map<string, Set<string>>();
  // By server: the latest load asked of it. An answer lands only while
  // its load is still that.
  const latest = new Map<string, number>();
  let asks = 0;
  const listeners = new Set<() => void>();

  const get = (serverId: string) => lists.get(serverId) ?? NOTHING_KNOWN;

  const set = (serverId: string, people: readonly MessageAuthor[] | undefined, failure?: unknown) => {
    const held = get(serverId);
    const ids = new Set(people?.map((person) => person.id));
    for (const id of awaited.get(serverId) ?? []) ids.add(id);
    lists.set(serverId, { people, ids: sameIds(held.ids, ids) ? held.ids : ids, failure });
    for (const listener of listeners) listener();
  };

  const load = async (serverId: string) => {
    const mine = ++asks;
    latest.set(serverId, mine);
    if (get(serverId).failure !== undefined) set(serverId, get(serverId).people);
    try {
      const people = await list(serverId);
      if (latest.get(serverId) !== mine) return;
      // Asked after every change noted, so the answer has them all.
      awaited.delete(serverId);
      set(serverId, people);
    } catch (err) {
      if (latest.get(serverId) === mine) set(serverId, get(serverId).people, err ?? new Error("The load failed."));
    }
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get,
    load,
    // Each asks again, which also makes any load already out an older one.
    noteBlocked: (serverId, person) => {
      const waiting = awaited.get(serverId) ?? new Set<string>();
      awaited.set(serverId, waiting.add(person.id));
      const { people } = get(serverId);
      // Newest first, and once only should they be in it already.
      set(serverId, people && [person, ...people.filter((each) => each.id !== person.id)]);
      void load(serverId);
    },
    noteUnblocked: (serverId, userId) => {
      awaited.get(serverId)?.delete(userId);
      set(
        serverId,
        get(serverId).people?.filter((person) => person.id !== userId),
      );
      void load(serverId);
    },
    forget: (serverId) => {
      latest.set(serverId, ++asks);
      awaited.delete(serverId);
      if (!lists.delete(serverId)) return;
      for (const listener of listeners) listener();
    },
  };
}
