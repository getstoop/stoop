import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The read hooks tell the ledger of arrivals shown read
// (api/shownRead.ts) when the reader leaves a place: the place changing,
// its list leaving the screen, or the list no longer following its
// bottom. Never on the read target going, which a tall arrival does for
// as long as its follow scroll is on its way to the end, with the read
// still to come. The hooks run here under a small stand-in for React's
// effects (the node environment has no DOM to render into): each render
// runs the effects whose dependencies changed, their cleanups first.

const fake = vi.hoisted(() => {
  type Slot = { deps?: unknown[]; cleanup?: (() => void) | undefined };
  const state = {
    slots: [] as unknown[],
    effects: [] as Slot[],
    cursor: 0,
    effectCursor: 0,
    pending: [] as (() => void)[],
    target: "",
    follows: true,
    leftPlace: vi.fn(),
  };
  const changed = (before?: unknown[], after?: unknown[]) =>
    !before ||
    !after ||
    before.length !== after.length ||
    before.some((value, index) => !Object.is(value, after[index]));
  const react = {
    useRef: (initial: unknown) => {
      const at = state.cursor++;
      if (!(at in state.slots)) state.slots[at] = { current: initial };
      return state.slots[at];
    },
    useState: (initial: unknown) => {
      const at = state.cursor++;
      if (!(at in state.slots))
        state.slots[at] =
          typeof initial === "function"
            ? (initial as () => unknown)()
            : initial;
      return [state.slots[at], () => {}];
    },
    useMemo: (make: () => unknown) => make(),
    useEffect: (run: () => (() => void) | undefined, deps?: unknown[]) => {
      const at = state.effectCursor++;
      const slot = state.effects[at] ?? {};
      state.effects[at] = slot;
      if (!changed(slot.deps, deps)) return;
      slot.deps = deps;
      state.pending.push(() => {
        slot.cleanup?.();
        slot.cleanup = run() ?? undefined;
      });
    },
  };
  return { state, react };
});

vi.mock("react", () => fake.react);
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("../api/blocks", () => ({ useBlockedLoaded: () => true }));
vi.mock("../api/channelLog", () => ({
  readsNewest: () => true,
  useAtEnd: () => fake.state.target !== "",
  useChannelItems: () => [],
  useFollows: () => fake.state.follows,
  useThreadItems: () => [],
  useView: () => undefined,
}));
vi.mock("../api/dms", () => ({
  useChannelRecord: () => ({ channel: { id: "c1" } }),
}));
vi.mock("../api/notifications", () => ({ hasAttention: () => false }));
vi.mock("../api/unreads", () => ({
  markChannelRead: vi.fn(),
  readOnArrivalTarget: () => "",
}));
vi.mock("../api/threads", () => ({ markThreadRead: vi.fn() }));
vi.mock("../core/unreads", () => ({
  channelReadTarget: () => fake.state.target,
  threadReadTarget: () => fake.state.target,
}));
vi.mock("../stores/connection", () => ({
  useConnectionStore: (pick: (state: unknown) => unknown) =>
    pick({ setActiveChannel: () => {} }),
}));
vi.mock("../api/shownRead", () => ({
  leftPlace: fake.state.leftPlace,
  readGaveUp: vi.fn(),
  readOut: vi.fn(),
  readRefused: vi.fn(),
}));

const { useMarkChannelRead } = await import("./useMarkChannelRead");
const { useMarkThreadRead } = await import("./useMarkThreadRead");

// One render of the hook, then its effects.
function render(hook: () => void) {
  fake.state.cursor = 0;
  fake.state.effectCursor = 0;
  hook();
  const effects = fake.state.pending.splice(0);
  for (const effect of effects) effect();
}

function unmount() {
  for (const slot of fake.state.effects) slot.cleanup?.();
}

afterEach(() => vi.unstubAllGlobals());

beforeEach(() => {
  // The read effects listen for focus and visibility.
  const target = { addEventListener() {}, removeEventListener() {} };
  vi.stubGlobal("document", target);
  vi.stubGlobal("window", target);
  fake.state.slots = [];
  fake.state.effects = [];
  fake.state.pending = [];
  fake.state.target = "m5";
  fake.state.follows = true;
  fake.state.leftPlace.mockClear();
});

describe("useMarkChannelRead leaving a place", () => {
  const channel = (channelId = "c1", onScreen = true) =>
    render(() => useMarkChannelRead("s1", channelId, onScreen));

  it("does not leave when the read target goes and comes back", () => {
    channel();
    // A tall arrival: off the end while its follow scroll is on its way.
    fake.state.target = "";
    channel();
    fake.state.target = "m6";
    channel();
    expect(fake.state.leftPlace).not.toHaveBeenCalled();
  });

  it("leaves when the channel changes, goes off screen or unmounts", () => {
    channel("c1");
    channel("c2");
    expect(fake.state.leftPlace).toHaveBeenLastCalledWith({
      spaceId: "s1",
      channelId: "c1",
      rootId: undefined,
    });
    channel("c2", false);
    expect(fake.state.leftPlace).toHaveBeenLastCalledWith({
      spaceId: "s1",
      channelId: "c2",
      rootId: undefined,
    });
    channel("c2");
    fake.state.leftPlace.mockClear();
    unmount();
    expect(fake.state.leftPlace).toHaveBeenCalledTimes(1);
  });

  it("leaves when the list stops following its bottom", () => {
    channel();
    fake.state.follows = false;
    channel();
    expect(fake.state.leftPlace).toHaveBeenCalledWith({
      spaceId: "s1",
      channelId: "c1",
      rootId: undefined,
    });
  });
});

describe("useMarkThreadRead leaving a place", () => {
  const thread = (rootId = "r1", onScreen = true) =>
    render(() => useMarkThreadRead("", "d1", rootId, onScreen));

  it("does not leave when the read target goes and comes back", () => {
    thread();
    fake.state.target = "";
    thread();
    fake.state.target = "m6";
    thread();
    expect(fake.state.leftPlace).not.toHaveBeenCalled();
  });

  it("leaves when the panel moves to another thread or closes", () => {
    thread("r1");
    thread("r2");
    expect(fake.state.leftPlace).toHaveBeenLastCalledWith({
      spaceId: "",
      channelId: "d1",
      rootId: "r1",
    });
    fake.state.leftPlace.mockClear();
    unmount();
    expect(fake.state.leftPlace).toHaveBeenCalledWith({
      spaceId: "",
      channelId: "d1",
      rootId: "r2",
    });
  });
});
