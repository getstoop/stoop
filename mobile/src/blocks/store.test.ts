import { create } from "@bufbuild/protobuf";
import { type MessageAuthor, MessageAuthorSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { describe, expect, it, vi } from "vitest";
import { blocksStore } from "./store";

const person = (id: string): MessageAuthor => create(MessageAuthorSchema, { id, username: id, displayName: id });
const JUNE = person("june");
const THEO = person("theo");
const PRIYA = person("priya");

// A call the test answers when it chooses.
function held() {
  let answer: (people: MessageAuthor[]) => void = () => {};
  let refuse: (reason: Error) => void = () => {};
  const call = new Promise<MessageAuthor[]>((resolve, reject) => {
    answer = resolve;
    refuse = reject;
  });
  return { call, answer, refuse };
}

// A store whose server answers what the test says, and how often it
// told its listeners.
function setup(first: MessageAuthor[] = []) {
  const list = vi.fn(async (_serverId: string): Promise<MessageAuthor[]> => first);
  const store = blocksStore({ list });
  const told = vi.fn();
  store.subscribe(told);
  return { list, store, told };
}

// Lets every call already made be answered.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const ids = (people: readonly MessageAuthor[] | undefined) => people?.map((each) => each.id);

describe("loading", () => {
  it("knows nothing of a server until its list has answered", async () => {
    const { store, told } = setup([JUNE, THEO]);
    expect(store.get("elm").people).toBeUndefined();
    expect(store.get("elm").ids.size).toBe(0);
    await store.load("elm");
    expect(ids(store.get("elm").people)).toEqual(["june", "theo"]);
    expect([...store.get("elm").ids]).toEqual(["june", "theo"]);
    expect(store.get("elm").failure).toBeUndefined();
    expect(told).toHaveBeenCalled();
  });

  it("keeps each server's list apart", async () => {
    const { list, store } = setup();
    list.mockImplementation(async (serverId) => (serverId === "elm" ? [JUNE] : [THEO]));
    await Promise.all([store.load("elm"), store.load("oak")]);
    expect(ids(store.get("elm").people)).toEqual(["june"]);
    expect(ids(store.get("oak").people)).toEqual(["theo"]);
  });

  it("takes what a later load says, as after a Ready: a block made on another device", async () => {
    const { list, store } = setup([JUNE]);
    await store.load("elm");
    list.mockResolvedValue([THEO, JUNE]);
    await store.load("elm");
    expect(ids(store.get("elm").people)).toEqual(["theo", "june"]);
    expect(store.get("elm").ids.has("theo")).toBe(true);
  });

  it("hands back the same list and the same set until something changes", async () => {
    const { store } = setup([JUNE]);
    await store.load("elm");
    const before = store.get("elm");
    expect(store.get("elm")).toBe(before);
    await store.load("elm");
    // The rows are the server's newest; who is blocked has not changed.
    expect(store.get("elm").ids).toBe(before.ids);
  });

  it("keeps what was held when a load fails, and takes the next one", async () => {
    const { list, store } = setup([JUNE]);
    await store.load("elm");
    list.mockRejectedValueOnce(new Error("no network"));
    await store.load("elm");
    expect(ids(store.get("elm").people)).toEqual(["june"]);
    expect(store.get("elm").failure).toEqual(new Error("no network"));
    list.mockResolvedValue([JUNE, THEO]);
    await store.load("elm");
    expect(ids(store.get("elm").people)).toEqual(["june", "theo"]);
    expect(store.get("elm").failure).toBeUndefined();
  });

  it("says a first load failed, until the next one starts", async () => {
    const { list, store } = setup();
    list.mockRejectedValueOnce(new Error("no network"));
    await store.load("elm");
    expect(store.get("elm")).toMatchObject({ people: undefined, failure: new Error("no network") });
    const again = held();
    list.mockReturnValueOnce(again.call);
    const loading = store.load("elm");
    expect(store.get("elm")).toMatchObject({ people: undefined, failure: undefined });
    again.answer([]);
    await loading;
    expect(store.get("elm").people).toEqual([]);
  });

  it("counts only the latest load asked", async () => {
    const { list, store } = setup();
    const slow = held();
    const quick = held();
    list.mockReturnValueOnce(slow.call).mockReturnValueOnce(quick.call);
    const first = store.load("elm");
    const second = store.load("elm");
    quick.answer([THEO]);
    await second;
    slow.answer([JUNE]);
    await first;
    expect(ids(store.get("elm").people)).toEqual(["theo"]);
  });

  it("drops an older load's failure too", async () => {
    const { list, store } = setup();
    const slow = held();
    list.mockReturnValueOnce(slow.call).mockResolvedValueOnce([THEO]);
    const first = store.load("elm");
    await store.load("elm");
    slow.refuse(new Error("timed out"));
    await first;
    expect(store.get("elm")).toMatchObject({ failure: undefined });
    expect(ids(store.get("elm").people)).toEqual(["theo"]);
  });
});

describe("a block made in the app", () => {
  it("goes first in the list at once, and the list is asked for after it", async () => {
    const { list, store, told } = setup([JUNE]);
    await store.load("elm");
    told.mockClear();
    const renamed = person("theo");
    renamed.displayName = "Theo Kim";
    list.mockResolvedValue([renamed, JUNE]);
    store.noteBlocked("elm", THEO);
    expect(store.get("elm").people).toEqual([THEO, JUNE]);
    expect(store.get("elm").ids.has("theo")).toBe(true);
    expect(told).toHaveBeenCalled();
    await settle();
    // The server's own row takes the noted one's place.
    expect(store.get("elm").people).toEqual([renamed, JUNE]);
  });

  it("is listed once when it was in the list already", async () => {
    const { store } = setup([JUNE, THEO]);
    await store.load("elm");
    store.noteBlocked("elm", THEO);
    expect(ids(store.get("elm").people)).toEqual(["theo", "june"]);
  });

  it("is not undone by a load that was already out", async () => {
    const { list, store } = setup();
    const before = held();
    list.mockReturnValueOnce(before.call).mockResolvedValue([THEO, JUNE]);
    const first = store.load("elm");
    store.noteBlocked("elm", THEO);
    before.answer([JUNE]);
    await first;
    await settle();
    expect(store.get("elm").ids.has("theo")).toBe(true);
    expect(ids(store.get("elm").people)).toEqual(["theo", "june"]);
  });

  it("stays listed when the list asked for after it fails", async () => {
    const { list, store } = setup([JUNE]);
    await store.load("elm");
    list.mockRejectedValueOnce(new Error("no network"));
    store.noteBlocked("elm", THEO);
    await settle();
    expect([...store.get("elm").ids].sort()).toEqual(["june", "theo"]);
    expect(ids(store.get("elm").people)).toEqual(["theo", "june"]);
  });

  it("is held by ID alone while the list has never answered, and listed once it does", async () => {
    const { list, store } = setup();
    list.mockRejectedValue(new Error("no network"));
    store.noteBlocked("elm", THEO);
    await settle();
    expect(store.get("elm").people).toBeUndefined();
    expect(store.get("elm").ids.has("theo")).toBe(true);
    // The next Ready brings the rows.
    list.mockResolvedValue([THEO, JUNE]);
    await store.load("elm");
    expect(ids(store.get("elm").people)).toEqual(["theo", "june"]);
  });

  it("gives way to the server once a later list answers without it", async () => {
    const { list, store } = setup([JUNE]);
    await store.load("elm");
    list.mockResolvedValue([THEO, JUNE]);
    store.noteBlocked("elm", THEO);
    await settle();
    // Unblocked on another device since.
    list.mockResolvedValue([JUNE]);
    await store.load("elm");
    expect([...store.get("elm").ids]).toEqual(["june"]);
  });
});

describe("an unblock made in the app", () => {
  it("takes the row and the ID off at once", async () => {
    const { list, store, told } = setup([JUNE, THEO]);
    await store.load("elm");
    told.mockClear();
    list.mockResolvedValue([JUNE]);
    store.noteUnblocked("elm", "theo");
    expect(ids(store.get("elm").people)).toEqual(["june"]);
    expect(store.get("elm").ids.has("theo")).toBe(false);
    expect(told).toHaveBeenCalled();
  });

  it("is not undone by a load that was already out", async () => {
    const { list, store } = setup([JUNE, THEO]);
    await store.load("elm");
    const before = held();
    list.mockReturnValueOnce(before.call).mockResolvedValue([JUNE]);
    const stale = store.load("elm");
    store.noteUnblocked("elm", "theo");
    before.answer([JUNE, THEO]);
    await stale;
    await settle();
    expect(ids(store.get("elm").people)).toEqual(["june"]);
    expect(store.get("elm").ids.has("theo")).toBe(false);
  });

  it("stays when the list asked for after it fails", async () => {
    const { list, store } = setup([JUNE, THEO]);
    await store.load("elm");
    list.mockRejectedValueOnce(new Error("no network"));
    store.noteUnblocked("elm", "theo");
    await settle();
    expect(ids(store.get("elm").people)).toEqual(["june"]);
  });

  it("undoes a block noted a moment before, whose row never came", async () => {
    const { list, store } = setup([JUNE]);
    await store.load("elm");
    list.mockRejectedValue(new Error("no network"));
    store.noteBlocked("elm", PRIYA);
    store.noteUnblocked("elm", "priya");
    await settle();
    expect([...store.get("elm").ids]).toEqual(["june"]);
  });

  it("still gets the list when it was made before the first load answered", async () => {
    const { list, store } = setup();
    const before = held();
    list.mockReturnValueOnce(before.call).mockResolvedValue([JUNE]);
    const first = store.load("elm");
    store.noteUnblocked("elm", "theo");
    before.answer([THEO, JUNE]);
    await first;
    await settle();
    expect(ids(store.get("elm").people)).toEqual(["june"]);
  });
});

describe("a session gone", () => {
  it("clears its server's list and leaves the others", async () => {
    const { store, told } = setup([PRIYA]);
    await Promise.all([store.load("elm"), store.load("oak")]);
    told.mockClear();
    store.forget("elm");
    expect(store.get("elm")).toMatchObject({ people: undefined, failure: undefined });
    expect(store.get("elm").ids.size).toBe(0);
    expect(ids(store.get("oak").people)).toEqual(["priya"]);
    expect(told).toHaveBeenCalled();
  });

  it("takes nothing from a load that was out for it, nor a block noted in it", async () => {
    const { list, store } = setup();
    const before = held();
    list.mockReturnValueOnce(before.call);
    const first = store.load("elm");
    store.forget("elm");
    before.answer([JUNE]);
    await first;
    expect(store.get("elm").people).toBeUndefined();

    list.mockRejectedValue(new Error("no network"));
    store.noteBlocked("elm", THEO);
    await settle();
    store.forget("elm");
    expect(store.get("elm").ids.size).toBe(0);
  });
});
