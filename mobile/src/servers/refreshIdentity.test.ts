import * as SecureStore from "expo-secure-store";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerIdentity } from "../api/identity";
import { forgetServer, type SavedServer } from "../api/servers";
import { refreshIdentity } from "./refreshIdentity";
import { serverList, type ServerListView } from "./serverList";

vi.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}));

// As saved before icons and descriptions were kept.
const OLD: SavedServer = { id: "aaaaaa", origin: "https://maple.example", name: "Maple", session: 2 };
const OTHER: SavedServer = { id: "bbbbbb", origin: "https://other.example", name: "Other", session: 1 };
const NOW: ServerIdentity = { name: "Maple Street", iconFileId: "icon-1", description: "Chat for the block." };

const write = vi.mocked(SecureStore.setItemAsync);

async function started(saved: SavedServer[]) {
  const views: ServerListView[] = [];
  const list = serverList(
    async () => saved,
    (view) => views.push(view),
  );
  await list.read();
  const servers = () => {
    const view = views[views.length - 1];
    return view.state === "known" ? view.servers : [];
  };
  return { change: list.change, servers };
}

beforeEach(() => {
  vi.clearAllMocks();
  write.mockResolvedValue();
});

describe("refreshIdentity", () => {
  it("asks the server at its origin and keeps its name, icon and description", async () => {
    const { change, servers } = await started([OTHER, OLD]);
    const ask = vi.fn(async () => NOW);
    await refreshIdentity(change, OLD, ask);
    expect(ask).toHaveBeenCalledWith(OLD.origin);
    // In its place, with its session, and nobody else's touched.
    expect(servers()).toEqual([OTHER, { ...OLD, ...NOW }]);
    expect(JSON.parse(write.mock.calls[0][1])).toEqual(servers());
  });

  it("saves nothing when the server says what is already kept", async () => {
    const { change, servers } = await started([{ ...OLD, ...NOW }]);
    await refreshIdentity(change, OLD, async () => ({ ...NOW }));
    expect(write).not.toHaveBeenCalled();
    expect(servers()).toEqual([{ ...OLD, ...NOW }]);
  });

  it("keeps what it had when the server doesn't answer", async () => {
    const { change, servers } = await started([{ ...OLD, ...NOW }]);
    await refreshIdentity(change, OLD, () => Promise.reject(new Error("unreachable")));
    expect(write).not.toHaveBeenCalled();
    expect(servers()).toEqual([{ ...OLD, ...NOW }]);
  });

  it("keeps what it had, without failing, when the keychain won't save", async () => {
    const { change, servers } = await started([OLD]);
    write.mockRejectedValue(new Error("keychain"));
    await expect(refreshIdentity(change, OLD, async () => NOW)).resolves.toBeUndefined();
    expect(servers()).toEqual([OLD]);
  });

  it("does not bring back a server forgotten while it was asked", async () => {
    const { change, servers } = await started([OLD, OTHER]);
    let answer!: (identity: ServerIdentity) => void;
    const asked = refreshIdentity(change, OLD, () => new Promise((resolve) => (answer = resolve)));
    await change((list) => forgetServer(list, OLD.id));
    answer(NOW);
    await asked;
    expect(servers()).toEqual([OTHER]);
  });

  it("asks a server once at a time: a Ready that comes while one is out is skipped", async () => {
    const { change, servers } = await started([OLD, OTHER]);
    let answer!: (identity: ServerIdentity) => void;
    const ask = vi.fn((_origin: string) => new Promise<ServerIdentity>((resolve) => (answer = resolve)));
    const first = refreshIdentity(change, OLD, ask);
    await refreshIdentity(change, OLD, ask);
    expect(ask).toHaveBeenCalledOnce();
    // Another server is not held up by it.
    const other = vi.fn(async () => ({ ...NOW, name: "Other Street" }));
    await refreshIdentity(change, OTHER, other);
    expect(other).toHaveBeenCalledOnce();
    answer(NOW);
    await first;
    expect(servers()[0]).toEqual({ ...OLD, ...NOW });
    // Answered, so the next Ready asks again, and after a failure too.
    await refreshIdentity(change, OLD, () => Promise.reject(new Error("unreachable")));
    const again = vi.fn(async () => NOW);
    await refreshIdentity(change, OLD, again);
    expect(again).toHaveBeenCalledOnce();
  });

  it("lands on the list a change made meanwhile left", async () => {
    const { change, servers } = await started([OLD, OTHER]);
    let answer!: (identity: ServerIdentity) => void;
    const asked = refreshIdentity(change, OLD, () => new Promise((resolve) => (answer = resolve)));
    await change(async (list) => [...list].reverse());
    answer(NOW);
    await asked;
    expect(servers()).toEqual([OTHER, { ...OLD, ...NOW }]);
  });
});
