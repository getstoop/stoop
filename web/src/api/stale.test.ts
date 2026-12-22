import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { patchList, refetch, refetchOlderThan } from "./stale";

// An observed query whose fetches resolve by hand, in order.
function observed(qc: QueryClient, key: string[]) {
  const answers: ((v: number) => void)[] = [];
  const queryFn = vi.fn(
    () => new Promise<number>((resolve) => answers.push(resolve)),
  );
  const observer = new QueryObserver(qc, { queryKey: key, queryFn });
  const unsubscribe = observer.subscribe(() => {});
  const settle = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  return { queryFn, answers, settle, unsubscribe };
}

describe("refetchOlderThan", () => {
  it("marks stale what landed before the cutoff and leaves the rest", async () => {
    const qc = new QueryClient();
    qc.setQueryData(["old"], 1);
    const cutoff = Date.now() + 1;
    await new Promise((r) => setTimeout(r, 2));
    qc.setQueryData(["new"], 2);

    await refetchOlderThan(qc, cutoff);

    expect(qc.getQueryState(["old"])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(["new"])?.isInvalidated).toBe(false);
  });

  it("fetches a first load again once it lands, not on top of it", async () => {
    const qc = new QueryClient();
    const q = observed(qc, ["slow"]);
    await q.settle();
    expect(q.queryFn).toHaveBeenCalledTimes(1);

    const done = refetchOlderThan(qc, Date.now());
    await q.settle();
    expect(
      q.queryFn,
      "nothing restarts while the load is in flight",
    ).toHaveBeenCalledTimes(1);

    q.answers[0]?.(1);
    await q.settle();
    expect(
      q.queryFn,
      "the load is repeated once it has landed",
    ).toHaveBeenCalledTimes(2);
    q.answers[1]?.(2);
    await done;
    expect(qc.getQueryData(["slow"])).toBe(2);
    q.unsubscribe();
  });
});

describe("refetch", () => {
  it("restarts a refetch that already has data", async () => {
    const qc = new QueryClient();
    const q = observed(qc, ["fast"]);
    q.answers[0]?.(1);
    await q.settle();
    const query = qc.getQueryCache().find({ queryKey: ["fast"] });
    if (!query) throw new Error("no query");

    const done = refetch(qc, query);
    await q.settle();
    expect(q.queryFn).toHaveBeenCalledTimes(2);
    q.answers[1]?.(2);
    await done;
    expect(qc.getQueryData(["fast"])).toBe(2);
    q.unsubscribe();
  });
});

// A list as the server would answer it, held and then changed here. The
// answers are given by hand, in the order they were asked for.
describe("patchList", () => {
  const listed = (qc: QueryClient) => {
    const answers: ((rows: string[]) => void)[] = [];
    const failures: ((reason: Error) => void)[] = [];
    const queryFn = vi.fn(
      () =>
        new Promise<string[]>((resolve, reject) => {
          answers.push(resolve);
          failures.push(reject);
        }),
    );
    const observer = new QueryObserver(qc, {
      queryKey: ["list"],
      queryFn,
      retry: false,
    });
    const errors: unknown[] = [];
    const unmount = observer.subscribe((result) => {
      if (result.error) errors.push(result.error);
    });
    const settle = async () => {
      for (let turn = 0; turn < 20; turn++) await Promise.resolve();
    };
    return {
      queryFn,
      errors,
      unmount,
      settle,
      held: () => qc.getQueryData<string[]>(["list"]),
      answer: async (index: number, rows: string[]) => {
        answers[index]?.(rows);
        await settle();
      },
      fail: async (index: number) => {
        failures[index]?.(new Error("unavailable"));
        await settle();
      },
      add: async (row: string, ahead = false) => {
        patchList<string>(qc, ["list"], (rows) => [...rows, row], ahead);
        await settle();
      },
      // What a page mounting the list does.
      fetchAgain: () => {
        const done = qc.refetchQueries({ queryKey: ["list"], exact: true });
        return { done };
      },
    };
  };

  it("fetches nothing when no fetch is out", async () => {
    const list = listed(new QueryClient());
    await list.answer(0, ["one"]);

    await list.add("two");

    expect(list.held()).toEqual(["one", "two"]);
    expect(list.queryFn).toHaveBeenCalledTimes(1);
  });

  it("drops the refetch that was out and asks again", async () => {
    const list = listed(new QueryClient());
    await list.answer(0, ["one"]);
    const { done } = list.fetchAgain();

    await list.add("two");
    expect(list.queryFn).toHaveBeenCalledTimes(3);

    await list.answer(1, ["one"]);
    expect(list.held(), "the older answer never lands").toEqual(["one", "two"]);

    await list.answer(2, ["one", "two", "three"]);
    // Whoever was waiting on the dropped fetch gets the newer answer.
    await done;
    expect(list.held()).toEqual(["one", "two", "three"]);
    expect(list.queryFn).toHaveBeenCalledTimes(3);
    expect(list.errors, "dropping one is not a failure").toEqual([]);
  });

  it("lets a first load land, then asks again", async () => {
    const list = listed(new QueryClient());

    await list.add("two");
    expect(list.queryFn, "not on top of the load").toHaveBeenCalledTimes(1);

    await list.answer(0, ["one"]);
    expect(list.held()).toEqual(["one"]);
    expect(list.queryFn).toHaveBeenCalledTimes(2);
    await list.answer(1, ["one", "two"]);
    expect(list.held()).toEqual(["one", "two"]);
    expect(list.queryFn).toHaveBeenCalledTimes(2);
  });

  it("has one request out and one owed in a burst", async () => {
    const list = listed(new QueryClient());
    await list.answer(0, []);
    list.fetchAgain();

    for (let row = 1; row <= 20; row++) await list.add(`row ${row}`);
    expect(list.queryFn, "one re-ask for all of them").toHaveBeenCalledTimes(3);

    await list.answer(2, ["row 1"]);
    expect(list.queryFn, "then the one owed").toHaveBeenCalledTimes(4);
    await list.answer(3, ["all twenty"]);
    expect(list.held()).toEqual(["all twenty"]);
    expect(list.queryFn, "and nothing after it").toHaveBeenCalledTimes(4);

    // Settled, the next change under a fetch starts over.
    list.fetchAgain();
    await list.add("later");
    expect(list.queryFn).toHaveBeenCalledTimes(6);
  });

  it("still sends the one owed when the re-ask fails", async () => {
    const list = listed(new QueryClient());
    await list.answer(0, []);
    list.fetchAgain();
    await list.add("one");
    await list.add("two");

    await list.fail(2);

    expect(list.queryFn).toHaveBeenCalledTimes(4);
    await list.answer(3, ["one", "two"]);
    expect(list.held()).toEqual(["one", "two"]);
  });

  it("does not ask for a change made ahead of the server", async () => {
    const list = listed(new QueryClient());
    await list.answer(0, ["one"]);
    list.fetchAgain();

    await list.add("two", true);

    expect(list.held()).toEqual(["one", "two"]);
    expect(list.queryFn).toHaveBeenCalledTimes(2);
  });

  it("drops the fetch of a list no page shows, for its next mount to ask", async () => {
    const qc = new QueryClient();
    const list = listed(qc);
    await list.answer(0, ["one"]);
    const { done } = list.fetchAgain();
    list.unmount();

    await list.add("two");
    await done;
    await list.answer(1, ["one"]);

    expect(list.held(), "the change is kept").toEqual(["one", "two"]);
    expect(list.queryFn).toHaveBeenCalledTimes(2);
    expect(qc.getQueryState(["list"])).toMatchObject({
      fetchStatus: "idle",
      status: "success",
      isInvalidated: true,
    });
  });
});
