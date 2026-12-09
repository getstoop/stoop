import { describe, expect, it } from "vitest";
import {
  answerWins,
  checkedFor,
  emailGateFor,
  emailGateShown,
  firstGate,
  forgetPassed,
  gateAfterAsking,
  gateAfterChange,
  hasPassed,
  heldGate,
  markPassed,
  retryGap,
  shouldAsk,
  waitingAnswerCounts,
} from "./gateRules";

const ready = (emailRequired: boolean, pendingAddress = "") => ({
  state: "ready" as const,
  emailRequired,
  email: { pendingAddress },
});

describe("emailGateFor", () => {
  it("opens for an account the server doesn't hold", () => {
    expect(emailGateFor(ready(false))).toEqual({ state: "open" });
    // The field alone decides, whatever addresses come with it.
    expect(emailGateFor(ready(false, "ada@example.com"))).toEqual({ state: "open" });
  });

  it("asks a held account for an address", () => {
    expect(emailGateFor(ready(true))).toEqual({ state: "add" });
    expect(emailGateFor({ state: "ready", emailRequired: true })).toEqual({ state: "add" });
  });

  it("waits on the link for a held account with an address pending", () => {
    expect(emailGateFor(ready(true, "ada@example.com"))).toEqual({ state: "sent", address: "ada@example.com" });
  });

  it("shows no gate without an answer", () => {
    expect(emailGateFor({ state: "ended" })).toEqual({ state: "unchecked" });
    expect(emailGateFor({ state: "failed" })).toEqual({ state: "unchecked" });
  });
});

describe("heldGate", () => {
  it("follows the pending address", () => {
    expect(heldGate({ pendingAddress: "ada@example.com" })).toEqual({ state: "sent", address: "ada@example.com" });
    expect(heldGate({ pendingAddress: "" })).toEqual({ state: "add" });
    expect(heldGate(undefined)).toEqual({ state: "add" });
  });
});

describe("gateAfterAsking", () => {
  const sent = { state: "sent" as const, address: "ada@example.com" };

  it("keeps the step up when the server can't be reached", () => {
    expect(gateAfterAsking(sent, { state: "failed" })).toEqual(sent);
    expect(gateAfterAsking({ state: "add" }, { state: "failed" })).toEqual({ state: "add" });
  });

  it("lets the person in once the address is confirmed", () => {
    expect(gateAfterAsking(sent, ready(false))).toEqual({ state: "open" });
  });

  it("goes back to the address when the server dropped the one waiting", () => {
    expect(gateAfterAsking(sent, ready(true))).toEqual({ state: "add" });
  });

  it("gives way when the sign-in has ended: the screens say so", () => {
    expect(gateAfterAsking(sent, { state: "ended" })).toEqual({ state: "unchecked" });
  });

  it("reads an answer plainly when no step is up", () => {
    expect(gateAfterAsking({ state: "loading" }, { state: "failed" })).toEqual({ state: "unchecked" });
    expect(gateAfterAsking({ state: "open" }, ready(true))).toEqual({ state: "add" });
  });
});

describe("checkedFor", () => {
  const waiting = { state: "sent" as const, address: "ada@example.com" };

  it("is still waiting when the same link is still out", () => {
    expect(checkedFor(waiting, ready(true, "ada@example.com"), true)).toBe("waiting");
  });

  it("is unreached when the server gave no answer", () => {
    expect(checkedFor(waiting, { state: "failed" }, true)).toBe("unreached");
  });

  it("leaves the rest to the gate", () => {
    expect(checkedFor(waiting, ready(false), true)).toBe("moved");
    expect(checkedFor(waiting, ready(true), true)).toBe("moved");
    expect(checkedFor(waiting, ready(true, "grace@example.com"), true)).toBe("moved");
    expect(checkedFor(waiting, { state: "ended" }, true)).toBe("moved");
    expect(checkedFor({ state: "add" }, ready(true, "ada@example.com"), true)).toBe("moved");
  });

  it("says nothing of an answer a newer one has overtaken", () => {
    expect(checkedFor(waiting, ready(true, "ada@example.com"), false)).toBe("moved");
    expect(checkedFor(waiting, { state: "failed" }, false)).toBe("moved");
  });
});

describe("emailGateShown", () => {
  it("is the step only for a held account", () => {
    expect(emailGateShown({ state: "add" })).toBe(true);
    expect(emailGateShown({ state: "sent", address: "a@b.c" })).toBe(true);
    expect(emailGateShown({ state: "loading" })).toBe(false);
    expect(emailGateShown({ state: "open" })).toBe(false);
    expect(emailGateShown({ state: "unchecked" })).toBe(false);
  });
});

describe("passed sessions", () => {
  it("remembers a session until a refusal forgets it", () => {
    expect(hasPassed("aaaaaa/1")).toBe(false);
    markPassed("aaaaaa/1");
    expect(hasPassed("aaaaaa/1")).toBe(true);
    expect(hasPassed("aaaaaa/2")).toBe(false);
    forgetPassed("aaaaaa/1");
    expect(hasPassed("aaaaaa/1")).toBe(false);
  });
});

describe("firstGate", () => {
  it("asks nothing for a session already seen not held", () => {
    expect(firstGate(true, null)).toEqual({ state: "open" });
    expect(firstGate(true, ready(true))).toEqual({ state: "open" });
  });

  it("reads the terms gate's answer when there is one", () => {
    expect(firstGate(false, ready(true, "ada@example.com"))).toEqual({ state: "sent", address: "ada@example.com" });
    expect(firstGate(false, ready(false))).toEqual({ state: "open" });
    expect(firstGate(false, { state: "failed" })).toEqual({ state: "unchecked" });
  });

  it("waits on its own question without one", () => {
    expect(firstGate(false, null)).toEqual({ state: "loading" });
  });
});

describe("answerWins", () => {
  // The terms gate asked first (1), the step asked after (2); 2 lands first.
  it("keeps a newer question's answer over an older one landing late", () => {
    expect(answerWins(2, 1)).toBe(false);
  });

  it("takes an answer to a question asked after the one shown", () => {
    expect(answerWins(1, 2)).toBe(true);
    expect(answerWins(0, 1)).toBe(true);
  });

  it("takes no answer twice", () => {
    expect(answerWins(2, 2)).toBe(false);
  });
});

describe("shouldAsk", () => {
  const open = { state: "open" as const };
  const unchecked = { state: "unchecked" as const };
  const add = { state: "add" as const };
  const loading = { state: "loading" as const };

  it("asks on mount only with nothing known", () => {
    expect(shouldAsk("mount", loading, 0)).toBe(true);
    expect(shouldAsk("mount", open, 0)).toBe(false);
    expect(shouldAsk("mount", add, 0)).toBe(false);
  });

  it("asks on a refusal while the screens are up, not while the step is", () => {
    expect(shouldAsk("refusal", open, 0)).toBe(true);
    expect(shouldAsk("refusal", unchecked, 0)).toBe(true);
    expect(shouldAsk("refusal", add, 0)).toBe(false);
    expect(shouldAsk("refusal", loading, 0)).toBe(false);
  });

  it("asks on coming back with the step up, or with no answer", () => {
    expect(shouldAsk("foreground", add, 0)).toBe(true);
    expect(shouldAsk("foreground", { state: "sent", address: "a@b.c" }, 0)).toBe(true);
    // A held account's socket never says Ready, so this can't wait on one.
    expect(shouldAsk("foreground", unchecked, 0)).toBe(true);
    expect(shouldAsk("foreground", open, 0)).toBe(false);
  });

  it("asks on Ready only with no answer", () => {
    expect(shouldAsk("ready", unchecked, 0)).toBe(true);
    expect(shouldAsk("ready", open, 0)).toBe(false);
    expect(shouldAsk("ready", add, 0)).toBe(false);
  });

  it("lets a question already out answer for a refusal or a Ready", () => {
    expect(shouldAsk("refusal", open, 1)).toBe(false);
    expect(shouldAsk("ready", unchecked, 1)).toBe(false);
    expect(shouldAsk("mount", loading, 1)).toBe(false);
  });

  // Asked (1) before the browser, back with the link confirmed: the new
  // question (2) goes out, and its answer outranks 1's whenever 1 lands.
  it("asks on coming back even with an older question out", () => {
    expect(shouldAsk("foreground", add, 1)).toBe(true);
    expect(shouldAsk("foreground", { state: "sent", address: "a@b.c" }, 3)).toBe(true);
    expect(shouldAsk("foreground", unchecked, 1)).toBe(true);
    expect(shouldAsk("foreground", open, 1)).toBe(false);
    expect(answerWins(2, 1)).toBe(false);
  });

  it("always asks after a change the server didn't describe", () => {
    expect(shouldAsk("changed", add, 0)).toBe(true);
    expect(shouldAsk("changed", { state: "sent", address: "a@b.c" }, 2)).toBe(true);
  });
});

describe("retryGap", () => {
  const add = { state: "add" as const };
  const failed = { state: "failed" as const };

  it("tries a few more times, further apart, when the server can't be reached with the step up", () => {
    expect(retryGap("foreground", add, failed, true, 0)).toBe(1000);
    expect(retryGap("foreground", add, failed, true, 1)).toBe(3000);
    expect(retryGap("foreground", add, failed, true, 2)).toBe(8000);
    expect(retryGap("foreground", add, failed, true, 3)).toBeNull();
  });

  it("doesn't retry an answer, an older question's failure or a failure with no step up", () => {
    expect(retryGap("foreground", add, ready(true), true, 0)).toBeNull();
    expect(retryGap("retry", { state: "open" }, ready(false), true, 0)).toBeNull();
    expect(retryGap("foreground", add, failed, false, 0)).toBeNull();
    expect(retryGap("retry", { state: "unchecked" }, failed, true, 0)).toBeNull();
    expect(retryGap("foreground", add, { state: "ended" }, true, 0)).toBeNull();
  });

  // Asked every few seconds already: a chain of retries behind each
  // failure would pile up while the server is out of reach.
  it("starts no retries behind a waiting question", () => {
    const sent = { state: "sent" as const, address: "a@b.c" };
    expect(retryGap("waiting", sent, failed, true, 0)).toBeNull();
    expect(retryGap("foreground", sent, failed, true, 0)).toBe(1000);
  });
});

describe("shouldAsk on a retry", () => {
  it("asks while the step is up and nothing else is out", () => {
    expect(shouldAsk("retry", { state: "add" }, 0)).toBe(true);
    expect(shouldAsk("retry", { state: "add" }, 1)).toBe(false);
    expect(shouldAsk("retry", { state: "open" }, 0)).toBe(false);
  });
});

describe("shouldAsk while waiting", () => {
  const sent = { state: "sent" as const, address: "a@b.c" };

  it("asks only on the sent step", () => {
    expect(shouldAsk("waiting", sent, 0)).toBe(true);
    expect(shouldAsk("waiting", { state: "add" }, 0)).toBe(false);
    expect(shouldAsk("waiting", { state: "open" }, 0)).toBe(false);
    expect(shouldAsk("waiting", { state: "unchecked" }, 0)).toBe(false);
    expect(shouldAsk("waiting", { state: "loading" }, 0)).toBe(false);
  });

  it("lets a question already out answer for it", () => {
    expect(shouldAsk("waiting", sent, 1)).toBe(false);
  });

  // The link opened on another device: the next question finds the
  // account let go. Out of reach, the step stays as it is.
  it("lifts the step once the address is confirmed, and keeps it when the server can't be reached", () => {
    expect(gateAfterAsking(sent, ready(false))).toEqual({ state: "open" });
    expect(gateAfterAsking(sent, { state: "failed" })).toEqual(sent);
  });
});

describe("gateAfterChange", () => {
  it("follows the addresses the server answered with", () => {
    expect(gateAfterChange({ address: "", pendingAddress: "ada@example.com" })).toEqual({
      state: "sent",
      address: "ada@example.com",
    });
    expect(gateAfterChange({ address: "", pendingAddress: "" })).toEqual({ state: "add" });
  });

  it("asks GetMe when the server said nothing", () => {
    expect(gateAfterChange(undefined)).toBeNull();
  });

  it("asks GetMe when an address was confirmed elsewhere meanwhile", () => {
    expect(gateAfterChange({ address: "ada@example.com", pendingAddress: "" })).toBeNull();
  });

  it("asks GetMe beside a confirmed address too, whatever waits", () => {
    expect(gateAfterChange({ address: "old@example.com", pendingAddress: "new@example.com" })).toBeNull();
  });
});

describe("waitingAnswerCounts", () => {
  it("counts only the account's own answer", () => {
    expect(waitingAnswerCounts(ready(true, "a@b.c"))).toBe(true);
    expect(waitingAnswerCounts(ready(false))).toBe(true);
  });

  it("leaves the step alone when the session ended or the server is out of reach", () => {
    expect(waitingAnswerCounts({ state: "ended" })).toBe(false);
    expect(waitingAnswerCounts({ state: "failed" })).toBe(false);
  });
});
