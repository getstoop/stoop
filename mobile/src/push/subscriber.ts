import { Code, ConnectError } from "@connectrpc/connect";
import type { ActivityKind } from "@stoop/gen/stoop/chat/v1/activity_pb";
import type { PushConfig, PushRegistration } from "../api/push";
import type { PushSubscriptionKeys } from "../../modules/stoop-push-keys";
import { type PushRecord, sameKinds } from "./record";
import { RelayError, type RelayEndpoint, type RelaySubscribe, type RelayTarget } from "./relay";
import { checkedWithinDay, renewReason, retryDelayMs } from "./renewal";

// Each signed-in server's push subscription, kept alive: one session,
// one subscription, its keys under the server's local ID (the ID the
// native side finds them by when a push arrives). Everything it touches is
// passed in, so the rules can be tested without a phone.
//
// The check (renewal.ts for its rules) runs for every server when asked:
// at launch, on return to the front, when the notification permission
// is granted, when a server is signed in to, when this phone's device
// token changes and when the kinds wanted change. One that completed is
// not repeated for a day unless the token or the kinds moved; one that
// failed is tried again with backoff. Servers are taken one at a time,
// and a server's removal waits its turn behind them, so nothing writes a
// record back after it was removed.

export type PushServer = { id: string; origin: string; session: number };

// What this build was made for. An iOS build signed without push has
// no environment; an Android build made without google-services.json
// is not configured. Neither can get a device token.
export type PushTargetInfo =
  | { platform: "apns"; appId: string; environment: "sandbox" | "production" | null }
  | { platform: "fcm"; appId: string; configured: boolean };

// What the relay is told of the build, or why the build has no push.
function relayTarget(build: PushTargetInfo): RelayTarget | string {
  if (build.platform === "fcm") {
    return build.configured ? { platform: "fcm", appId: build.appId } : "this build has no Firebase config";
  }
  return build.environment
    ? { platform: "apns", appId: build.appId, environment: build.environment }
    : "this build is not signed for push";
}

export type SubscriberDeps = {
  // Push is on in this build: a relay is set and the build has the
  // native module.
  relayUrl: string | null;
  supported: boolean;
  servers: () => PushServer[];
  sessionToken: (id: string) => Promise<string | null>;
  // The notification permission is granted.
  allowed: () => Promise<boolean>;
  // This phone's device token: APNs's, hex, or FCM's registration token.
  deviceToken: () => Promise<string>;
  target: () => Promise<PushTargetInfo>;
  ensureKeys: (id: string) => Promise<PushSubscriptionKeys>;
  removeKeys: (id: string) => Promise<void>;
  getConfig: (origin: string, token: string) => Promise<PushConfig>;
  register: (origin: string, token: string, registration: PushRegistration) => Promise<void>;
  update: (origin: string, token: string, kinds: ActivityKind[]) => Promise<void>;
  remove: (origin: string, token: string) => Promise<void>;
  subscribe: (relayUrl: string, request: RelaySubscribe) => Promise<RelayEndpoint>;
  records: {
    get: (id: string) => Promise<PushRecord | null>;
    set: (id: string, record: PushRecord) => Promise<void>;
    remove: (id: string) => Promise<void>;
  };
  // The kinds a server's pushes carry, or null until the saved settings are read.
  kinds: (serverId: string) => ActivityKind[] | null;
  // Whether the server's last check failed and left this phone no
  // working subscription there. True only while a retry waits.
  failing: (serverId: string, failing: boolean) => void;
  now: () => number;
  // Runs done after ms; the returned function calls it off.
  wait: (ms: number, done: () => void) => () => void;
  // A development build's line in Metro's log; never an endpoint, a key or a token.
  log: (line: string) => void;
};

export type PushSubscriber = {
  // Checks every saved server, in turn.
  check: () => void;
  // The platform said this phone's device token; a new one is checked at once.
  tokenSeen: (token: string) => void;
  // The kinds wanted may have changed: servers told other kinds are told again.
  kindsChanged: () => void;
  // The server is being signed out of or removed: it is asked to delete
  // the subscription (best effort), and the phone forgets the keys and
  // the record whatever it said. Resolves once the server has answered
  // or given up, never rejecting; the phone's side follows in turn.
  // Nothing need wait on it.
  leave: (server: PushServer, token: string | null) => Promise<void>;
  // Resolves when nothing is left to do (tests).
  idle: () => Promise<void>;
};

type Task =
  | { type: "check"; serverId: string; force: boolean }
  | { type: "leave"; server: PushServer; told: Promise<string>; again: (() => Promise<void>) | null };

// A retry belongs to the session that failed: a new sign-in starts afresh.
// `failing` is what the screen was told (deps.failing).
type Retry = { session: number; failures: number; failing: boolean; at: number; cancel: () => void };

// The outcome of a step that failed and why, as the log line says it.
class Failed extends Error {
  readonly original: unknown;
  constructor(step: string, original: unknown) {
    super(`${step}: ${original instanceof Error ? original.message : String(original)}`);
    this.original = original;
  }
}

const codeOf = (error: unknown) => (error instanceof ConnectError ? error.code : null);

export function pushSubscriber(deps: SubscriberDeps): PushSubscriber {
  const relayUrl = deps.supported ? deps.relayUrl : null;
  const on = relayUrl !== null;
  const queue: Task[] = [];
  let running = false;
  let idleWaiters: (() => void)[] = [];
  const retries = new Map<string, Retry>();
  // A check that completed with nothing to keep (push off, no push on the
  // server), by session, so the day holds for it too.
  const doneAt = new Map<string, number>();
  let lastToken: string | null = null;
  // Counts tokens heard from the platform, so an ask that was under way
  // can tell its answer is older.
  let tokensHeard = 0;
  // The device token for the pass under way, dropped when the queue
  // empties or the ask fails; and this build's target, which never changes.
  let passToken: Promise<string> | null = null;
  let target: Promise<PushTargetInfo> | null = null;
  let saidOff = false;
  // The server whose check is running, if any.
  let checking: string | null = null;

  const line = (server: PushServer, outcome: string) => {
    let host = server.origin;
    try {
      host = new URL(server.origin).host;
    } catch {}
    deps.log(`PUSH_SUBSCRIBE ${server.id} ${host} ${outcome}`);
  };

  const sayOff = () => {
    if (saidOff) return;
    saidOff = true;
    deps.log(`PUSH_SUBSCRIBE off: ${deps.supported ? "no relay URL in this build" : "unsupported on this platform"}`);
  };

  const pump = async () => {
    if (running) return;
    running = true;
    for (let task = queue.shift(); task; task = queue.shift()) {
      try {
        if (task.type === "check") {
          checking = task.serverId;
          await checkServer(task.serverId, task.force).finally(() => {
            checking = null;
          });
        }
        else await leaveServer(task);
      } catch {
        // Every step catches its own; nothing stops the queue.
      }
    }
    running = false;
    passToken = null;
    const waiters = idleWaiters;
    idleWaiters = [];
    for (const waiter of waiters) waiter();
  };

  const enqueueCheck = (serverId: string, force: boolean) => {
    const queued = queue.find((task) => task.type === "check" && task.serverId === serverId);
    if (queued && queued.type === "check") queued.force ||= force;
    else queue.push({ type: "check", serverId, force });
    void pump();
  };

  const checkAll = () => {
    if (!on) return sayOff();
    for (const server of deps.servers()) enqueueCheck(server.id, false);
  };

  const succeeded = (serverId: string) => {
    retries.get(serverId)?.cancel();
    retries.delete(serverId);
    deps.failing(serverId, false);
  };

  const failed = (server: PushServer, error: Failed, working: boolean) => {
    const before = retries.get(server.id);
    before?.cancel();
    const failures = (before?.session === server.session ? before.failures : 0) + 1;
    const delay = retryDelayMs(failures, error.original instanceof RelayError ? error.original.retryAfterMs : null);
    const cancel = deps.wait(delay, () => enqueueCheck(server.id, true));
    // One already failing stays so until a check completes.
    const failing = !working || (before?.session === server.session && before.failing);
    retries.set(server.id, { session: server.session, failures, failing, at: deps.now() + delay, cancel });
    deps.failing(server.id, failing);
    line(server, `failed: ${error.message} (retry in ${Math.round(delay / 1000)} s)`);
  };

  // A step that may fail, named for the log.
  const step = async <Result>(name: string, run: () => Promise<Result>): Promise<Result> => {
    try {
      return await run();
    } catch (error) {
      throw new Failed(name, error);
    }
  };

  const checkServer = async (serverId: string, force: boolean) => {
    const server = deps.servers().find((saved) => saved.id === serverId);
    if (!server) return succeeded(serverId);
    let retry = retries.get(serverId);
    if (retry && retry.session !== server.session) {
      succeeded(serverId);
      retry = undefined;
    }
    const waiting = retry && deps.now() < retry.at ? retry : null;
    // A skip here may leave nothing trying, so nothing is said to be failing.
    if (!(await deps.allowed())) {
      deps.failing(serverId, false);
      return line(server, "skipped: notifications not allowed");
    }
    const token = await deps.sessionToken(serverId).catch(() => null);
    if (!token) {
      deps.failing(serverId, false);
      return line(server, "skipped: signed out");
    }
    const session = `${serverId}/${server.session}`;
    // Whether the record's subscription still delivers, as far as the
    // check got: a failure over one that does is not a phone without push.
    let working = false;
    try {
      const kinds = deps.kinds(serverId);
      if (!kinds) return line(server, "skipped: notification settings not read yet");
      const stored = await deps.records.get(serverId).catch(() => null);
      const record = stored && stored.session === server.session ? stored : null;
      working = record !== null && record.expiresAt > deps.now();
      // While a failure waits out its backoff, the subscription the server
      // still has is told new kinds (an opt-out must not wait hours); the
      // rest waits for the retry.
      if (waiting) {
        // The subscription may have stopped delivering during the wait.
        if (lastToken !== null && record?.deviceToken !== lastToken) working = false;
        waiting.failing ||= !working;
        deps.failing(serverId, waiting.failing);
        if (!record || sameKinds(record.kinds, kinds)) return line(server, "skipped: waiting to retry");
        try {
          await deps.update(server.origin, token, kinds);
          await deps.records.set(serverId, { ...record, kinds });
          return line(server, "updated kinds (a retry still waits)");
        } catch (error) {
          return line(server, `skipped: waiting to retry (kinds not sent: ${error instanceof Error ? error.message : String(error)})`);
        }
      }
      // The day holds unless the token (as last heard) or the kinds moved.
      if (!force) {
        if (
          record &&
          lastToken !== null &&
          record.deviceToken === lastToken &&
          sameKinds(record.kinds, kinds) &&
          checkedWithinDay(record.checkedAt, deps.now())
        ) {
          return;
        }
        // Push off or absent on the server, or a build without it.
        if (checkedWithinDay(doneAt.get(session), deps.now())) return;
      }
      // A build without push (relayTarget) gets no device token: asked
      // first, so it is a quiet skip and not a retry.
      target ??= deps.target();
      const build = relayTarget(
        await target.catch((error) => {
          target = null;
          throw error;
        }),
      );
      if (typeof build === "string") {
        succeeded(serverId);
        doneAt.set(session, deps.now());
        return line(server, `skipped: ${build}`);
      }
      // Asked once a pass, however many servers.
      passToken ??= deps.deviceToken();
      const asked = passToken;
      const heard = tokensHeard;
      let deviceToken = await step("device token", () => asked).catch((error) => {
        passToken = null;
        throw error;
      });
      // A newer token heard while asking wins over the answer.
      if (heard !== tokensHeard && lastToken) deviceToken = lastToken;
      lastToken = deviceToken;
      if (record?.deviceToken !== deviceToken) working = false;
      if (
        !force &&
        record &&
        record.deviceToken === deviceToken &&
        sameKinds(record.kinds, kinds) &&
        checkedWithinDay(record.checkedAt, deps.now())
      ) {
        return;
      }
      let config: PushConfig;
      try {
        config = await deps.getConfig(server.origin, token);
      } catch (error) {
        if (codeOf(error) !== Code.Unimplemented) throw new Failed("push config", error);
        succeeded(serverId);
        doneAt.set(session, deps.now());
        return line(server, "skipped: the server has no push");
      }
      if (!config.enabled) {
        succeeded(serverId);
        doneAt.set(session, deps.now());
        return line(server, "skipped: push is off on the server");
      }
      if (record?.vapidKey !== config.serverKey) working = false;
      let reason = renewReason(record, deps.now(), deviceToken, config.serverKey);
      if (record && !reason) {
        try {
          await deps.update(server.origin, token, kinds);
        } catch (error) {
          if (codeOf(error) !== Code.NotFound) throw new Failed("update", error);
          reason = "the server had no subscription";
          working = false;
        }
        if (!reason) {
          await step("save record", () => deps.records.set(serverId, { ...record, kinds, checkedAt: deps.now() }));
          succeeded(serverId);
          return line(server, "updated");
        }
      }
      // A subscription made afresh (a new sign-in, or none known here) gets
      // keys of its own, so an earlier one, if a server kept it, can no
      // longer be read here. Renewal keeps them.
      if (!record) await step("keys", () => deps.removeKeys(serverId));
      const keys = await step("keys", () => deps.ensureKeys(serverId));
      const relay = relayUrl;
      if (!relay) return;
      const issued = await step("relay", () =>
        deps.subscribe(relay, { ...build, token: deviceToken, vapidKey: config.serverKey }),
      );
      const issuedAt = deps.now();
      await step("register", () =>
        deps.register(server.origin, token, {
          endpoint: issued.endpoint,
          p256dh: keys.p256dh,
          auth: keys.auth,
          localServerId: serverId,
          kinds,
        }),
      );
      await step("save record", () =>
        deps.records.set(serverId, {
          session: server.session,
          localServerId: serverId,
          endpoint: issued.endpoint,
          issuedAt,
          expiresAt: issued.expiresAt,
          vapidKey: config.serverKey,
          deviceToken,
          kinds,
          checkedAt: deps.now(),
        }),
      );
      succeeded(serverId);
      line(server, record ? `renewed: ${reason}` : "subscribed");
    } catch (error) {
      const failure = error instanceof Failed ? error : new Failed("check", error);
      if (codeOf(failure.original) === Code.Unauthenticated) {
        succeeded(serverId);
        return line(server, "skipped: signed out");
      }
      failed(server, failure, working);
    }
  };

  // The phone's side of a removal, in turn behind any check still
  // running for it; the server was asked at once (leave).
  const leaveServer = async ({ server, told, again }: Extract<Task, { type: "leave" }>) => {
    retries.get(server.id)?.cancel();
    retries.delete(server.id);
    for (const key of doneAt.keys()) if (key.startsWith(`${server.id}/`)) doneAt.delete(key);
    deps.failing(server.id, false);
    if (!deps.supported) return;
    // A check that was running as the server was asked may have
    // registered after it: ask once more, now that it is done.
    if (again) await again().catch(() => {});
    const keysGone = await deps.removeKeys(server.id).then(
      () => "",
      (error) => `; keys not removed (${error instanceof Error ? error.message : String(error)})`,
    );
    const recordGone = await deps.records.remove(server.id).then(
      () => "",
      (error) => `; record not removed (${error instanceof Error ? error.message : String(error)})`,
    );
    line(server, `removed: ${await told}${keysGone}${recordGone}`);
  };

  return {
    check: checkAll,
    tokenSeen: (token) => {
      if (!on || token === lastToken) return;
      lastToken = token;
      tokensHeard++;
      // A pass under way may hold the old one.
      passToken = Promise.resolve(token);
      checkAll();
    },
    kindsChanged: () => {
      if (on) checkAll();
    },
    leave: (server, token) => {
      // The server is asked now, not in turn, beside the session's end
      // (which takes the subscription with it on the server anyway, so
      // this matters only when that end is lost). A check still running
      // for it may register after this; the session's end takes that too.
      const told: Promise<string> =
        deps.supported && token
          ? deps.remove(server.origin, token).then(
              () => "told the server",
              (error) => `the server was not told (${error instanceof Error ? error.message : String(error)})`,
            )
          : Promise.resolve("the server was not told (signed out)");
      // A check still waiting for this server is for a session that is ending.
      for (let index = queue.length - 1; index >= 0; index--) {
        const task = queue[index];
        if (task.type === "check" && task.serverId === server.id) queue.splice(index, 1);
      }
      const again = deps.supported && token && checking === server.id ? () => deps.remove(server.origin, token) : null;
      queue.push({ type: "leave", server, told, again });
      void pump();
      return told.then(() => {});
    },
    idle: () =>
      running || queue.length > 0 ? new Promise<void>((resolve) => idleWaiters.push(resolve)) : Promise.resolve(),
  };
}
