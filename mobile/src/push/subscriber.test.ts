import { Code, ConnectError } from "@connectrpc/connect";
import { ActivityKind } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { describe, expect, it } from "vitest";
import type { PushRecord } from "./record";
import { RelayError, type RelaySubscribe } from "./relay";
import { DAY_MS } from "./renewal";
import { type PushServer, pushSubscriber, type SubscriberDeps } from "./subscriber";

const START = Date.UTC(2026, 10, 17, 12);
const ALL = [ActivityKind.MENTION, ActivityKind.REPLY, ActivityKind.DM, ActivityKind.THREAD_REPLY];

// A phone, its servers and the relay in memory. `calls` is every call
// that went out, in order; `fail` makes the named call reject once with
// the given error each time it is set.
function world(change: Partial<SubscriberDeps> = {}) {
  let now = START;
  const servers: PushServer[] = [
    { id: "aaa111", origin: "https://one.example", session: 1 },
    { id: "bbb222", origin: "https://two.example", session: 1 },
  ];
  const tokens = new Map([
    ["aaa111", "token-one"],
    ["bbb222", "token-two"],
  ]);
  const records = new Map<string, PushRecord>();
  const keys = new Set<string>();
  const calls: string[] = [];
  // What the relay was asked, whole.
  const requests: RelaySubscribe[] = [];
  const lines: string[] = [];
  const timers: { at: number; done: () => void; off: boolean }[] = [];
  const fail = new Map<string, unknown>();
  // The servers the subscriber says are failing.
  const failing = new Set<string>();
  const state = {
    deviceToken: "d1",
    serverKey: "key-1",
    kinds: ALL as ActivityKind[] | null,
    allowed: true,
    issued: 0,
  };
  const maybeFail = (name: string) => {
    const error = fail.get(name);
    if (error !== undefined) {
      fail.delete(name);
      throw error;
    }
  };

  const deps: SubscriberDeps = {
    relayUrl: "https://relay.example",
    supported: true,
    servers: () => servers,
    sessionToken: async (id) => tokens.get(id) ?? null,
    allowed: async () => state.allowed,
    deviceToken: async () => {
      calls.push("deviceToken");
      maybeFail("deviceToken");
      return state.deviceToken;
    },
    target: async () => ({ platform: "apns", appId: "org.getstoop.dev", environment: "sandbox" }),
    ensureKeys: async (id) => {
      keys.add(id);
      return { p256dh: `p256dh-${id}`, auth: `auth-${id}` };
    },
    removeKeys: async (id) => {
      calls.push(`removeKeys ${id}`);
      keys.delete(id);
    },
    getConfig: async (origin) => {
      calls.push(`getConfig ${origin}`);
      maybeFail(`getConfig ${origin}`);
      return { enabled: true, serverKey: state.serverKey };
    },
    register: async (origin, _token, registration) => {
      calls.push(`register ${origin} ${registration.localServerId} ${registration.endpoint}`);
      maybeFail(`register ${origin}`);
    },
    update: async (origin, _token, kinds) => {
      calls.push(`update ${origin} ${kinds.join(",")}`);
      maybeFail(`update ${origin}`);
    },
    remove: async (origin) => {
      calls.push(`remove ${origin}`);
      maybeFail(`remove ${origin}`);
    },
    subscribe: async (_relay, request) => {
      calls.push(`relay ${request.platform === "apns" ? request.environment : "fcm"} ${request.token} ${request.vapidKey}`);
      requests.push(request);
      maybeFail("relay");
      state.issued++;
      return { endpoint: `https://relay.example/push/${state.issued}`, expiresAt: now + 30 * DAY_MS };
    },
    records: {
      get: async (id) => records.get(id) ?? null,
      set: async (id, record) => {
        records.set(id, record);
      },
      remove: async (id) => {
        calls.push(`removeRecord ${id}`);
        records.delete(id);
      },
    },
    kinds: () => state.kinds,
    failing: (id, on) => {
      if (on) failing.add(id);
      else failing.delete(id);
    },
    now: () => now,
    wait: (ms, done) => {
      const timer = { at: now + ms, done, off: false };
      timers.push(timer);
      return () => {
        timer.off = true;
      };
    },
    log: (line) => lines.push(line),
    ...change,
  };
  const subscriber = pushSubscriber(deps);

  return {
    subscriber,
    // The calls that leave the phone, without the asks for the device token.
    out: () => calls.filter((call) => call !== "deviceToken"),
    servers,
    tokens,
    records,
    keys,
    calls,
    requests,
    lines,
    fail,
    failing,
    state,
    timers: () => timers.filter((timer) => !timer.off),
    advance: (ms: number) => {
      now += ms;
      for (const timer of timers) {
        if (!timer.off && timer.at <= now) {
          timer.off = true;
          timer.done();
        }
      }
    },
    // Runs a check and waits for it.
    async check() {
      subscriber.check();
      await subscriber.idle();
    },
  };
}

describe("the check", () => {
  it("subscribes each server in turn, keyed by its local ID", async () => {
    const phone = world();
    await phone.check();
    expect(phone.out()).toEqual([
      "getConfig https://one.example",
      "removeKeys aaa111",
      "relay sandbox d1 key-1",
      "register https://one.example aaa111 https://relay.example/push/1",
      "getConfig https://two.example",
      "removeKeys bbb222",
      "relay sandbox d1 key-1",
      "register https://two.example bbb222 https://relay.example/push/2",
    ]);
    expect([...phone.keys]).toEqual(["aaa111", "bbb222"]);
    expect(phone.records.get("aaa111")).toEqual({
      session: 1,
      localServerId: "aaa111",
      endpoint: "https://relay.example/push/1",
      issuedAt: START,
      expiresAt: START + 30 * DAY_MS,
      vapidKey: "key-1",
      deviceToken: "d1",
      kinds: ALL,
      checkedAt: START,
    });
    expect(phone.lines).toEqual([
      "PUSH_SUBSCRIBE aaa111 one.example subscribed",
      "PUSH_SUBSCRIBE bbb222 two.example subscribed",
    ]);
  });

  it("is not repeated within a day of completing, and updates after it", async () => {
    const phone = world();
    await phone.check();
    phone.calls.length = 0;
    phone.advance(DAY_MS - 1);
    await phone.check();
    expect(phone.out()).toEqual([]);
    phone.advance(1);
    await phone.check();
    expect(phone.out()).toEqual([
      "getConfig https://one.example",
      `update https://one.example ${ALL.join(",")}`,
      "getConfig https://two.example",
      `update https://two.example ${ALL.join(",")}`,
    ]);
    expect(phone.records.get("aaa111")?.checkedAt).toBe(START + DAY_MS);
    expect(phone.records.get("aaa111")?.endpoint).toBe("https://relay.example/push/1");
  });

  it("renews at 7 days old with the same keys", async () => {
    const phone = world();
    await phone.check();
    phone.calls.length = 0;
    phone.advance(7 * DAY_MS);
    await phone.check();
    expect(phone.out().filter((call) => call.startsWith("relay"))).toHaveLength(2);
    expect(phone.records.get("aaa111")?.issuedAt).toBe(START + 7 * DAY_MS);
    expect(phone.lines.at(-2)).toBe("PUSH_SUBSCRIBE aaa111 one.example renewed: 7 days old");
  });

  it("renews when the server's key changed, at the next daily check", async () => {
    const phone = world();
    await phone.check();
    phone.state.serverKey = "key-2";
    phone.advance(DAY_MS);
    await phone.check();
    expect(phone.records.get("aaa111")?.vapidKey).toBe("key-2");
    expect(phone.lines).toContain("PUSH_SUBSCRIBE aaa111 one.example renewed: server key changed");
  });

  it("renews at once when the server answers NotFound", async () => {
    const phone = world();
    await phone.check();
    phone.advance(DAY_MS);
    phone.fail.set("update https://one.example", new ConnectError("no row", Code.NotFound));
    await phone.check();
    expect(phone.records.get("aaa111")?.endpoint).toBe("https://relay.example/push/3");
    expect(phone.lines).toContain("PUSH_SUBSCRIBE aaa111 one.example renewed: the server had no subscription");
  });

  it("renews every server when the device token changes, whatever the day", async () => {
    const phone = world();
    await phone.check();
    phone.calls.length = 0;
    phone.state.deviceToken = "d2";
    phone.subscriber.tokenSeen("d2");
    await phone.subscriber.idle();
    expect(phone.out().filter((call) => call.startsWith("relay"))).toEqual(["relay sandbox d2 key-1", "relay sandbox d2 key-1"]);
    expect(phone.records.get("bbb222")?.deviceToken).toBe("d2");
    // The same token again is nothing new.
    phone.calls.length = 0;
    phone.subscriber.tokenSeen("d2");
    await phone.subscriber.idle();
    expect(phone.out()).toEqual([]);
  });

  it("tells the server new kinds at once", async () => {
    const phone = world();
    await phone.check();
    phone.calls.length = 0;
    phone.state.kinds = [ActivityKind.DM];
    phone.subscriber.kindsChanged();
    await phone.subscriber.idle();
    expect(phone.out()).toEqual([
      "getConfig https://one.example",
      `update https://one.example ${ActivityKind.DM}`,
      "getConfig https://two.example",
      `update https://two.example ${ActivityKind.DM}`,
    ]);
    expect(phone.records.get("aaa111")?.kinds).toEqual([ActivityKind.DM]);
  });

  it("registers a new sign-in to the same server as a new subscription, with new keys", async () => {
    const phone = world();
    await phone.check();
    phone.servers[0] = { ...phone.servers[0], session: 2 };
    phone.calls.length = 0;
    await phone.check();
    expect(phone.calls.slice(0, 3)).toEqual(["deviceToken", "getConfig https://one.example", "removeKeys aaa111"]);
    expect(phone.records.get("aaa111")?.session).toBe(2);
    expect(phone.lines.at(-1)).toBe("PUSH_SUBSCRIBE aaa111 one.example subscribed");
  });

  it("skips quietly while notifications are not allowed, and does not use up the day", async () => {
    const phone = world();
    phone.state.allowed = false;
    await phone.check();
    expect(phone.out()).toEqual([]);
    expect(phone.lines[0]).toBe("PUSH_SUBSCRIBE aaa111 one.example skipped: notifications not allowed");
    phone.state.allowed = true;
    await phone.check();
    expect(phone.records.size).toBe(2);
  });

  it("skips a server without push for the day", async () => {
    const phone = world();
    phone.fail.set("getConfig https://one.example", new ConnectError("no such procedure", Code.Unimplemented));
    await phone.check();
    expect(phone.records.has("aaa111")).toBe(false);
    expect(phone.records.has("bbb222")).toBe(true);
    expect(phone.lines[0]).toBe("PUSH_SUBSCRIBE aaa111 one.example skipped: the server has no push");
    phone.calls.length = 0;
    await phone.check();
    expect(phone.out()).toEqual([]);
    expect(phone.timers()).toEqual([]);
  });

  it("skips a build signed without push, before asking for a device token it can't have", async () => {
    const phone = world({ target: async () => ({ platform: "apns", appId: "org.getstoop.dev", environment: null }) });
    phone.fail.set("deviceToken", new Error("no aps-environment"));
    await phone.check();
    expect(phone.calls).toEqual([]);
    expect(phone.lines[0]).toBe("PUSH_SUBSCRIBE aaa111 one.example skipped: this build is not signed for push");
    expect(phone.timers()).toEqual([]);
  });

  it("subscribes an Android phone as fcm, with its package name and no environment", async () => {
    const phone = world({
      target: async () => ({ platform: "fcm", appId: "org.getstoop.app", configured: true }),
    });
    phone.state.deviceToken = "fcm-registration-token";
    await phone.check();
    const request = { platform: "fcm", appId: "org.getstoop.app", token: "fcm-registration-token", vapidKey: "key-1" };
    expect(phone.requests).toEqual([request, request]);
    expect(phone.out()).toEqual([
      "getConfig https://one.example",
      "removeKeys aaa111",
      "relay fcm fcm-registration-token key-1",
      "register https://one.example aaa111 https://relay.example/push/1",
      "getConfig https://two.example",
      "removeKeys bbb222",
      "relay fcm fcm-registration-token key-1",
      "register https://two.example bbb222 https://relay.example/push/2",
    ]);
    expect(phone.records.get("aaa111")?.deviceToken).toBe("fcm-registration-token");
    expect(phone.lines).toEqual([
      "PUSH_SUBSCRIBE aaa111 one.example subscribed",
      "PUSH_SUBSCRIBE bbb222 two.example subscribed",
    ]);
  });

  it("skips an Android build without Firebase config once, and does not retry", async () => {
    const phone = world({
      target: async () => ({ platform: "fcm", appId: "org.getstoop.app", configured: false }),
    });
    phone.fail.set("deviceToken", new Error("FirebaseApp is not initialized"));
    await phone.check();
    expect(phone.calls).toEqual([]);
    expect(phone.lines).toEqual([
      "PUSH_SUBSCRIBE aaa111 one.example skipped: this build has no Firebase config",
      "PUSH_SUBSCRIBE bbb222 two.example skipped: this build has no Firebase config",
    ]);
    expect(phone.timers()).toEqual([]);
    // The day holds: a second check asks nothing and says nothing.
    phone.lines.length = 0;
    await phone.check();
    expect(phone.calls).toEqual([]);
    expect(phone.lines).toEqual([]);
    expect(phone.timers()).toEqual([]);
  });

  it("skips for the day a server whose push went off, though it has a record", async () => {
    const phone = world();
    await phone.check();
    phone.advance(DAY_MS);
    phone.fail.set("getConfig https://one.example", new ConnectError("no such procedure", Code.Unimplemented));
    await phone.check();
    phone.calls.length = 0;
    phone.advance(60_000);
    await phone.check();
    expect(phone.calls).toEqual([]);
  });

  it("uses a token heard while the ask was under way", async () => {
    let answer: (token: string) => void = () => {};
    const slow = world({
      deviceToken: () =>
        new Promise<string>((resolve) => {
          answer = resolve;
        }),
    });
    slow.servers.pop();
    slow.subscriber.check();
    await new Promise((resolve) => setTimeout(resolve, 0));
    slow.subscriber.tokenSeen("d2");
    answer("d1");
    await slow.subscriber.idle();
    expect(slow.records.get("aaa111")?.deviceToken).toBe("d2");
  });

  it("waits for the saved notification settings before telling a server any kinds", async () => {
    const phone = world();
    phone.state.kinds = null;
    await phone.check();
    expect(phone.calls).toEqual([]);
    expect(phone.lines[0]).toBe("PUSH_SUBSCRIBE aaa111 one.example skipped: notification settings not read yet");
    phone.state.kinds = [ActivityKind.DM];
    phone.subscriber.kindsChanged();
    await phone.subscriber.idle();
    expect(phone.records.get("aaa111")?.kinds).toEqual([ActivityKind.DM]);
  });

  it("asks for the device token once a pass, and not at all within the day", async () => {
    const phone = world();
    await phone.check();
    expect(phone.calls.filter((call) => call === "deviceToken")).toHaveLength(1);
    phone.calls.length = 0;
    await phone.check();
    expect(phone.calls).toEqual([]);
  });
});

describe("failures", () => {
  it("keep the old record and retry with backoff, honouring Retry-After", async () => {
    const phone = world();
    await phone.check();
    const before = phone.records.get("aaa111");
    phone.advance(7 * DAY_MS);
    phone.fail.set("relay", new RelayError(429, "relay answered 429", 300_000));
    await phone.check();
    expect(phone.records.get("aaa111")).toEqual(before);
    expect(phone.lines).toContain("PUSH_SUBSCRIBE aaa111 one.example failed: relay: relay answered 429 (retry in 300 s)");
    // The other server is not held up.
    expect(phone.records.get("bbb222")?.issuedAt).toBe(START + 7 * DAY_MS);

    // Not before Retry-After, even when the app comes to the front.
    phone.calls.length = 0;
    phone.advance(60_000);
    await phone.check();
    expect(phone.out().filter((call) => call.includes("one.example"))).toEqual([]);

    phone.advance(240_000);
    await phone.subscriber.idle();
    expect(phone.records.get("aaa111")?.issuedAt).toBe(START + 7 * DAY_MS + 300_000);
    expect(phone.timers()).toEqual([]);
  });

  it("double the wait each time and do not use up the day", async () => {
    const phone = world();
    phone.servers.pop();
    phone.fail.set("getConfig https://one.example", new Error("offline"));
    await phone.check();
    expect(phone.lines.at(-1)).toBe("PUSH_SUBSCRIBE aaa111 one.example failed: push config: offline (retry in 60 s)");
    phone.fail.set("getConfig https://one.example", new Error("offline"));
    phone.advance(60_000);
    await phone.subscriber.idle();
    expect(phone.lines.at(-1)).toBe("PUSH_SUBSCRIBE aaa111 one.example failed: push config: offline (retry in 120 s)");
    phone.advance(120_000);
    await phone.subscriber.idle();
    expect(phone.lines.at(-1)).toBe("PUSH_SUBSCRIBE aaa111 one.example subscribed");
  });

  it("renew again after a NotFound whose renewal failed, though the record was checked today", async () => {
    const phone = world();
    phone.servers.pop();
    await phone.check();
    phone.advance(DAY_MS);
    phone.fail.set("update https://one.example", new ConnectError("no row", Code.NotFound));
    phone.fail.set("register https://one.example", new Error("offline"));
    await phone.check();
    expect(phone.lines.at(-1)).toBe("PUSH_SUBSCRIBE aaa111 one.example failed: register: offline (retry in 60 s)");
    // The server still has no row, and the retry is not held by the day.
    phone.fail.set("update https://one.example", new ConnectError("no row", Code.NotFound));
    phone.advance(60_000);
    await phone.subscriber.idle();
    expect(phone.lines.at(-1)).toBe("PUSH_SUBSCRIBE aaa111 one.example renewed: the server had no subscription");
  });

  it("belong to the session: a new sign-in does not wait out the old one's", async () => {
    const phone = world();
    phone.servers.pop();
    phone.fail.set("relay", new RelayError(429, "relay answered 429", 3_600_000));
    await phone.check();
    phone.servers[0] = { ...phone.servers[0], session: 2 };
    await phone.check();
    expect(phone.records.get("aaa111")?.session).toBe(2);
    expect(phone.timers()).toEqual([]);
  });

  it("still tell the server new kinds while a renewal waits out its backoff", async () => {
    const phone = world();
    phone.servers.pop();
    await phone.check();
    phone.advance(7 * DAY_MS);
    phone.fail.set("relay", new RelayError(429, "relay answered 429", 3_600_000));
    await phone.check();
    phone.calls.length = 0;
    phone.state.kinds = [];
    phone.subscriber.kindsChanged();
    await phone.subscriber.idle();
    expect(phone.out()).toEqual(["update https://one.example "]);
    expect(phone.records.get("aaa111")?.kinds).toEqual([]);
    expect(phone.lines.at(-1)).toBe("PUSH_SUBSCRIBE aaa111 one.example updated kinds (a retry still waits)");
    expect(phone.timers()).toHaveLength(1);
  });

  it("stop at a session the server says is over", async () => {
    const phone = world();
    phone.servers.pop();
    phone.fail.set("getConfig https://one.example", new ConnectError("not logged in", Code.Unauthenticated));
    await phone.check();
    expect(phone.lines.at(-1)).toBe("PUSH_SUBSCRIBE aaa111 one.example skipped: signed out");
    expect(phone.timers()).toEqual([]);
  });
});

describe("failing", () => {
  it("is a failed first subscription, through its retries, until one succeeds", async () => {
    const phone = world();
    phone.servers.pop();
    expect(phone.failing.size).toBe(0);
    phone.fail.set("relay", new RelayError(503, "relay answered 503", null));
    await phone.check();
    expect([...phone.failing]).toEqual(["aaa111"]);
    expect(phone.timers()).toHaveLength(1);
    phone.fail.set("deviceToken", new Error("the platform gave no device token"));
    phone.advance(60_000);
    await phone.subscriber.idle();
    expect([...phone.failing]).toEqual(["aaa111"]);
    expect(phone.timers()).toHaveLength(1);
    phone.advance(120_000);
    await phone.subscriber.idle();
    expect(phone.failing.size).toBe(0);
  });

  it("is only the server that failed", async () => {
    const phone = world();
    phone.fail.set("register https://two.example", new Error("offline"));
    await phone.check();
    expect([...phone.failing]).toEqual(["bbb222"]);
  });

  it("is not a renewal or an update that failed over a subscription that still delivers", async () => {
    const phone = world();
    phone.servers.pop();
    await phone.check();
    phone.advance(DAY_MS);
    phone.fail.set("update https://one.example", new Error("offline"));
    await phone.check();
    expect(phone.timers()).toHaveLength(1);
    expect(phone.failing.size).toBe(0);
    phone.advance(7 * DAY_MS);
    phone.fail.set("relay", new RelayError(503, "relay answered 503", null));
    await phone.check();
    expect(phone.timers()).toHaveLength(1);
    expect(phone.failing.size).toBe(0);
  });

  it("is a failed renewal once the subscription no longer delivers", async () => {
    const expired = world();
    expired.servers.pop();
    await expired.check();
    expired.advance(30 * DAY_MS);
    expired.fail.set("relay", new RelayError(503, "relay answered 503", null));
    await expired.check();
    expect([...expired.failing]).toEqual(["aaa111"]);

    const newToken = world();
    newToken.servers.pop();
    await newToken.check();
    newToken.fail.set("relay", new RelayError(503, "relay answered 503", null));
    newToken.subscriber.tokenSeen("d2");
    await newToken.subscriber.idle();
    expect([...newToken.failing]).toEqual(["aaa111"]);

    const newKey = world();
    newKey.servers.pop();
    await newKey.check();
    newKey.advance(DAY_MS);
    newKey.state.serverKey = "key-2";
    newKey.fail.set("relay", new RelayError(503, "relay answered 503", null));
    await newKey.check();
    expect([...newKey.failing]).toEqual(["aaa111"]);

    const forgotten = world();
    forgotten.servers.pop();
    await forgotten.check();
    forgotten.advance(DAY_MS);
    forgotten.fail.set("update https://one.example", new ConnectError("no row", Code.NotFound));
    forgotten.fail.set("register https://one.example", new Error("offline"));
    await forgotten.check();
    expect([...forgotten.failing]).toEqual(["aaa111"]);
  });

  it("is a quiet failure whose subscription stops delivering while the retry waits", async () => {
    const expired = world();
    expired.servers.pop();
    await expired.check();
    expired.advance(29 * DAY_MS);
    expired.fail.set("relay", new RelayError(429, "relay answered 429", 2 * DAY_MS));
    await expired.check();
    expect(expired.failing.size).toBe(0);
    expired.advance(DAY_MS);
    await expired.check();
    expect([...expired.failing]).toEqual(["aaa111"]);
    expect(expired.timers()).toHaveLength(1);
    expired.advance(DAY_MS);
    await expired.subscriber.idle();
    expect(expired.failing.size).toBe(0);

    const newToken = world();
    newToken.servers.pop();
    await newToken.check();
    newToken.advance(7 * DAY_MS);
    newToken.fail.set("relay", new RelayError(503, "relay answered 503", null));
    await newToken.check();
    expect(newToken.failing.size).toBe(0);
    newToken.subscriber.tokenSeen("d2");
    await newToken.subscriber.idle();
    expect([...newToken.failing]).toEqual(["aaa111"]);
    expect(newToken.timers()).toHaveLength(1);
  });

  it("ends where nothing is left trying: signed out, left, or notifications no longer allowed", async () => {
    const over = world();
    over.servers.pop();
    over.fail.set("relay", new RelayError(503, "relay answered 503", null));
    await over.check();
    over.fail.set("getConfig https://one.example", new ConnectError("not logged in", Code.Unauthenticated));
    over.advance(60_000);
    await over.subscriber.idle();
    expect(over.failing.size).toBe(0);
    expect(over.timers()).toEqual([]);

    const left = world();
    left.servers.pop();
    left.fail.set("relay", new RelayError(503, "relay answered 503", null));
    await left.check();
    await left.subscriber.leave(left.servers[0], "token-one");
    await left.subscriber.idle();
    expect(left.failing.size).toBe(0);

    const disallowed = world();
    disallowed.servers.pop();
    disallowed.fail.set("relay", new RelayError(503, "relay answered 503", null));
    await disallowed.check();
    disallowed.state.allowed = false;
    await disallowed.check();
    expect(disallowed.failing.size).toBe(0);
    // Allowed again with the retry still waiting, it is failing as before.
    disallowed.state.allowed = true;
    await disallowed.check();
    expect([...disallowed.failing]).toEqual(["aaa111"]);
    expect(disallowed.timers()).toHaveLength(1);

    const noToken = world();
    noToken.servers.pop();
    noToken.fail.set("relay", new RelayError(503, "relay answered 503", null));
    await noToken.check();
    noToken.tokens.delete("aaa111");
    await noToken.check();
    expect(noToken.failing.size).toBe(0);

    const pushOff = world();
    pushOff.servers.pop();
    pushOff.fail.set("relay", new RelayError(503, "relay answered 503", null));
    await pushOff.check();
    pushOff.fail.set("getConfig https://one.example", new ConnectError("no such method", Code.Unimplemented));
    pushOff.advance(60_000);
    await pushOff.subscriber.idle();
    expect(pushOff.failing.size).toBe(0);
  });

  it("is never a build or a server without push", async () => {
    const unsigned = world({ target: async () => ({ platform: "apns", appId: "org.getstoop.dev", environment: null }) });
    await unsigned.check();
    const noRelay = world({ relayUrl: null });
    await noRelay.check();
    const noPush = world();
    noPush.fail.set("getConfig https://one.example", new ConnectError("no such method", Code.Unimplemented));
    noPush.servers.pop();
    await noPush.check();
    expect([unsigned.failing.size, noRelay.failing.size, noPush.failing.size]).toEqual([0, 0, 0]);
  });
});

describe("leaving a server", () => {
  it("deletes on the server, then forgets the keys and the record", async () => {
    const phone = world();
    await phone.check();
    phone.calls.length = 0;
    await phone.subscriber.leave(phone.servers[0], "token-one");
    await phone.subscriber.idle();
    expect(phone.out()).toEqual(["remove https://one.example", "removeKeys aaa111", "removeRecord aaa111"]);
    expect(phone.records.has("aaa111")).toBe(false);
    expect(phone.keys.has("aaa111")).toBe(false);
    expect(phone.lines.at(-1)).toBe("PUSH_SUBSCRIBE aaa111 one.example removed: told the server");
  });

  it("forgets them even when the server can't be told", async () => {
    const phone = world();
    await phone.check();
    phone.fail.set("remove https://one.example", new Error("offline"));
    await phone.subscriber.leave(phone.servers[0], "token-one");
    await phone.subscriber.idle();
    expect(phone.records.has("aaa111")).toBe(false);
    expect(phone.keys.has("aaa111")).toBe(false);
    expect(phone.lines.at(-1)).toBe("PUSH_SUBSCRIBE aaa111 one.example removed: the server was not told (offline)");
  });

  it("forgets them with no session to ask with", async () => {
    const phone = world();
    await phone.check();
    phone.calls.length = 0;
    await phone.subscriber.leave(phone.servers[0], null);
    await phone.subscriber.idle();
    expect(phone.out()).toEqual(["removeKeys aaa111", "removeRecord aaa111"]);
  });

  it("waits for a check in progress, and drops one still to come", async () => {
    const phone = world();
    phone.subscriber.check();
    const leaving = phone.servers[1];
    void phone.subscriber.leave(leaving, "token-two");
    phone.servers.pop();
    await phone.subscriber.idle();
    expect(phone.records.has("aaa111")).toBe(true);
    expect(phone.records.has("bbb222")).toBe(false);
    expect(phone.out()).not.toContain("getConfig https://two.example");
    expect(phone.timers()).toEqual([]);
  });

  it("asks the server again after a check that was running as it left", async () => {
    let answer: () => void = () => {};
    const phone = world({
      getConfig: () =>
        new Promise((resolve) => {
          answer = () => resolve({ enabled: true, serverKey: "key-1" });
        }),
    });
    phone.servers.pop();
    phone.subscriber.check();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const leaving = phone.subscriber.leave(phone.servers[0], "token-one");
    answer();
    await leaving;
    await phone.subscriber.idle();
    expect(phone.out().filter((call) => call.startsWith("remove "))).toEqual([
      "remove https://one.example",
      "remove https://one.example",
    ]);
    expect(phone.out().at(-3)).toBe("remove https://one.example");
    expect(phone.records.has("aaa111")).toBe(false);
  });

  it("calls off a retry that was waiting", async () => {
    const phone = world();
    phone.fail.set("relay", new RelayError(503, "relay answered 503"));
    await phone.check();
    expect(phone.timers()).toHaveLength(1);
    await phone.subscriber.leave(phone.servers[0], "token-one");
    await phone.subscriber.idle();
    expect(phone.timers()).toEqual([]);
  });
});

describe("off", () => {
  it("does nothing without a relay URL", async () => {
    const phone = world({ relayUrl: null });
    await phone.check();
    phone.subscriber.tokenSeen("d1");
    phone.subscriber.kindsChanged();
    await phone.subscriber.idle();
    expect(phone.out()).toEqual([]);
    expect(phone.lines).toEqual(["PUSH_SUBSCRIBE off: no relay URL in this build"]);
  });

  it("does nothing where push is unsupported, leaving included", async () => {
    const phone = world({ supported: false });
    await phone.check();
    await phone.subscriber.leave(phone.servers[0], "token-one");
    await phone.subscriber.idle();
    expect(phone.out()).toEqual([]);
    expect(phone.lines).toEqual(["PUSH_SUBSCRIBE off: unsupported on this platform"]);
  });
});
