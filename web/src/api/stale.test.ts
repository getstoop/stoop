import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { refetch, refetchIfInFlight, refetchOlderThan } from "./stale";

// An observed query whose fetches resolve, or fail, by hand, in order.
function observed(qc: QueryClient, key: string[]) {
  const answers: ((v: number) => void)[] = [];
  const failures: ((reason: Error) => void)[] = [];
  const queryFn = vi.fn(
    () =>
      new Promise<number>((resolve, reject) => {
        answers.push(resolve);
        failures.push(reject);
      }),
  );
  const observer = new QueryObserver(qc, {
    queryKey: key,
    queryFn,
    retry: false,
  });
  const unsubscribe = observer.subscribe(() => {});
  const settle = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  return { queryFn, answers, failures, settle, unsubscribe };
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

// What a writer calls after patching a held list (api/unreads.ts): the
// answer that finally lands must have been requested after the patch,
// without a request per patch.
describe("refetchIfInFlight", () => {
  it("fetches nothing when no fetch is out", async () => {
    const qc = new QueryClient();
    const q = observed(qc, ["list"]);
    q.answers[0]?.(1);
    await q.settle();

    refetchIfInFlight(qc, ["list"]);
    await q.settle();

    expect(q.queryFn).toHaveBeenCalledTimes(1);
    q.unsubscribe();
  });

  it("drops the fetch out and asks once more, then once for every patch since", async () => {
    const qc = new QueryClient();
    const q = observed(qc, ["list"]);
    q.answers[0]?.(1);
    await q.settle();
    void qc.refetchQueries({ queryKey: ["list"], exact: true });
    await q.settle();
    expect(q.queryFn).toHaveBeenCalledTimes(2);

    // The first patch re-asks at once; the fetch that was out is dropped.
    refetchIfInFlight(qc, ["list"]);
    await q.settle();
    expect(q.queryFn).toHaveBeenCalledTimes(3);
    q.answers[1]?.(2);
    await q.settle();
    expect(qc.getQueryData(["list"]), "the older answer is dropped").toBe(1);

    // Three more while the re-ask is out: its request may have reached
    // the server before them, so one more is owed, not three, and not
    // before it lands.
    refetchIfInFlight(qc, ["list"]);
    refetchIfInFlight(qc, ["list"]);
    refetchIfInFlight(qc, ["list"]);
    await q.settle();
    expect(q.queryFn).toHaveBeenCalledTimes(3);
    q.answers[2]?.(3);
    await q.settle();
    expect(q.queryFn).toHaveBeenCalledTimes(4);

    q.answers[3]?.(4);
    await q.settle();
    expect(qc.getQueryData(["list"])).toBe(4);
    expect(q.queryFn, "nothing is owed after that").toHaveBeenCalledTimes(4);

    // Settled, the next patch under a fetch starts over.
    void qc.refetchQueries({ queryKey: ["list"], exact: true });
    await q.settle();
    refetchIfInFlight(qc, ["list"]);
    await q.settle();
    expect(q.queryFn).toHaveBeenCalledTimes(6);
    q.unsubscribe();
  });

  it("asks once after a first load lands, however many patches came", async () => {
    const qc = new QueryClient();
    const q = observed(qc, ["list"]);
    await q.settle();
    expect(q.queryFn).toHaveBeenCalledTimes(1);

    refetchIfInFlight(qc, ["list"]);
    refetchIfInFlight(qc, ["list"]);
    refetchIfInFlight(qc, ["list"]);
    await q.settle();
    expect(
      q.queryFn,
      "nothing restarts while the load is in flight",
    ).toHaveBeenCalledTimes(1);

    q.answers[0]?.(1);
    await q.settle();
    expect(q.queryFn).toHaveBeenCalledTimes(2);
    q.answers[1]?.(2);
    await q.settle();
    expect(qc.getQueryData(["list"])).toBe(2);
    expect(q.queryFn).toHaveBeenCalledTimes(2);
    q.unsubscribe();
  });

  // The price of one re-ask at a time: the one already out can answer
  // from before a later patch, and shows for a round trip.
  it("lets the re-ask out land over a later patch until the owed one answers", async () => {
    const qc = new QueryClient();
    const q = observed(qc, ["list"]);
    q.answers[0]?.(1);
    await q.settle();
    void qc.refetchQueries({ queryKey: ["list"], exact: true });
    await q.settle();

    qc.setQueryData(["list"], 10);
    refetchIfInFlight(qc, ["list"]);
    await q.settle();
    qc.setQueryData(["list"], 20);
    refetchIfInFlight(qc, ["list"]);
    await q.settle();
    expect(q.queryFn).toHaveBeenCalledTimes(3);

    // The re-ask answers with the first patch's state only.
    q.answers[2]?.(10);
    await q.settle();
    expect(qc.getQueryData(["list"]), "the older state, for now").toBe(10);
    expect(q.queryFn).toHaveBeenCalledTimes(4);

    q.answers[3]?.(20);
    await q.settle();
    expect(qc.getQueryData(["list"])).toBe(20);
    expect(q.queryFn).toHaveBeenCalledTimes(4);
    q.unsubscribe();
  });

  // A re-ask out and a fetch under it, with one more owed.
  const owing = async (qc: QueryClient) => {
    const q = observed(qc, ["list"]);
    q.answers[0]?.(1);
    await q.settle();
    void qc.refetchQueries({ queryKey: ["list"], exact: true });
    await q.settle();
    refetchIfInFlight(qc, ["list"]);
    await q.settle();
    refetchIfInFlight(qc, ["list"]);
    await q.settle();
    expect(q.queryFn).toHaveBeenCalledTimes(3);
    return q;
  };
  // A patch under a fetch asks again, as when nothing was ever owed.
  const startsOver = async (
    qc: QueryClient,
    q: Awaited<ReturnType<typeof owing>>,
  ) => {
    const before = q.queryFn.mock.calls.length;
    void qc.refetchQueries({ queryKey: ["list"], exact: true });
    await q.settle();
    refetchIfInFlight(qc, ["list"]);
    await q.settle();
    expect(q.queryFn).toHaveBeenCalledTimes(before + 2);
  };

  it("sends the owed one when the re-ask out fails", async () => {
    const qc = new QueryClient();
    const q = await owing(qc);

    q.failures[2]?.(new Error("unavailable"));
    await q.settle();
    expect(q.queryFn).toHaveBeenCalledTimes(4);
    q.answers[3]?.(4);
    await q.settle();
    expect(qc.getQueryData(["list"])).toBe(4);
    expect(q.queryFn).toHaveBeenCalledTimes(4);

    await startsOver(qc, q);
    q.unsubscribe();
  });

  it("sends the owed one when the re-ask out is cancelled", async () => {
    const qc = new QueryClient();
    const q = await owing(qc);

    await qc.cancelQueries({ queryKey: ["list"], exact: true });
    await q.settle();
    expect(q.queryFn).toHaveBeenCalledTimes(4);
    q.answers[3]?.(4);
    await q.settle();
    expect(qc.getQueryData(["list"])).toBe(4);
    expect(q.queryFn).toHaveBeenCalledTimes(4);

    await startsOver(qc, q);
    q.unsubscribe();
  });

  it("owes nothing after a re-ask that was cancelled with none owed", async () => {
    const qc = new QueryClient();
    const q = observed(qc, ["list"]);
    q.answers[0]?.(1);
    await q.settle();
    void qc.refetchQueries({ queryKey: ["list"], exact: true });
    await q.settle();
    refetchIfInFlight(qc, ["list"]);
    await q.settle();

    await qc.cancelQueries({ queryKey: ["list"], exact: true });
    await q.settle();
    expect(q.queryFn).toHaveBeenCalledTimes(3);

    await startsOver(qc, q);
    q.unsubscribe();
  });

  it("leaves a list nobody has mounted", async () => {
    const qc = new QueryClient();
    const q = observed(qc, ["list"]);
    q.answers[0]?.(1);
    await q.settle();
    void qc.refetchQueries({ queryKey: ["list"], exact: true });
    await q.settle();
    q.unsubscribe();

    refetchIfInFlight(qc, ["list"]);
    await q.settle();

    expect(q.queryFn).toHaveBeenCalledTimes(2);
  });
});
