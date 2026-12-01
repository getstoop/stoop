import type { NativePushKeys, PushSubscriptionKeys } from "../../modules/stoop-push-keys";

// The phone's side of encrypted push, over the native module
// (modules/stoop-push-keys): the keys a subscription's pushes are
// encrypted to, and a small store for whatever shows a push with no
// JavaScript running (the notification service extension on iOS, the
// messaging service on Android).
//
// Keys are per ID, which is the caller's to choose (a subscription's);
// here it is only a short name. On iOS an ID has keys when the keychain
// holds them, and the keychain outlives the app: after the app is
// deleted and installed again, `ensure` for an ID it had before answers
// with the same keys. On Android the keys are files of the app's and go
// with it, so a new install makes new ones. The store outlives the app
// on neither.

// Why a call was refused:
//   unsupported  no native module (a build from before it)
//   unavailable  iOS: the build has no app group (signed without one)
//   invalid      not an ID or key this takes, or a value JSON can't hold
//   locked       iOS: the keychain is closed until the phone is first
//                unlocked after a restart; the keys may be there, so ask
//                again later
//   failed       the keychain, the Android Keystore or the file system
//                refused
// Neither "locked" nor "failed" says an ID has no keys: never answer
// one by removing and making them again.
export type PushKeysErrorCode = "unsupported" | "unavailable" | "invalid" | "locked" | "failed";

export class PushKeysError extends Error {
  readonly code: PushKeysErrorCode;

  constructor(code: PushKeysErrorCode, message: string) {
    super(message);
    this.name = "PushKeysError";
    this.code = code;
  }
}

export type PushKeys = {
  // False where every call below rejects as "unsupported".
  supported: boolean;
  // The ID's keys, made if it has none.
  ensure(id: string): Promise<PushSubscriptionKeys>;
  // The ID's public key (p256dh), or null when it has no keys.
  publicKey(id: string): Promise<string | null>;
  // Forgets the ID's keys; nothing to forget is not an error.
  remove(id: string): Promise<void>;
  // The store, a JSON value per key. A value that is not JSON any more
  // reads as null.
  store: {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<void>;
    remove(key: string): Promise<void>;
  };
};

// What the native side takes for an ID or a key (PushGroup.swift and
// PushNames.kt check the same): it becomes a keychain account or a
// file's name.
const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function validName(name: string): boolean {
  return NAME.test(name);
}

const NATIVE_CODES: Record<string, PushKeysErrorCode> = {
  ERR_PUSH_KEYS_UNAVAILABLE: "unavailable",
  ERR_PUSH_KEYS_INVALID_NAME: "invalid",
  ERR_PUSH_KEYS_LOCKED: "locked",
};

function refusal(error: unknown): PushKeysError {
  if (error instanceof PushKeysError) return error;
  const code = (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : String(error);
  return new PushKeysError((typeof code === "string" && NATIVE_CODES[code]) || "failed", message);
}

export function pushKeysOver(native: NativePushKeys | null): PushKeys {
  // One call to the native module, after its name is checked, with
  // whatever it rejects with turned into a PushKeysError.
  async function call<Result>(name: string, run: (native: NativePushKeys) => Promise<Result>): Promise<Result> {
    if (!native) throw new PushKeysError("unsupported", "Push keys are not supported on this platform");
    if (!validName(name)) throw new PushKeysError("invalid", `Not a valid ID or key: '${name}'`);
    try {
      return await run(native);
    } catch (error) {
      throw refusal(error);
    }
  }

  return {
    supported: native !== null,
    ensure: (id) => call(id, (module) => module.ensureKeys(id)),
    publicKey: (id) => call(id, (module) => module.publicKey(id)),
    remove: (id) => call(id, (module) => module.deleteKeys(id)),
    store: {
      get: (key) =>
        call(key, async (module) => {
          const text = await module.getItem(key);
          if (text === null) return null;
          try {
            return JSON.parse(text) as unknown;
          } catch {
            return null;
          }
        }),
      set: (key, value) =>
        call(key, (module) => {
          // undefined for what JSON leaves out (undefined, a function);
          // a throw for what it cannot write (a cycle, a BigInt).
          let text: string | undefined;
          try {
            text = JSON.stringify(value);
          } catch {
            text = undefined;
          }
          if (text === undefined) throw new PushKeysError("invalid", `Not a JSON value for '${key}'`);
          return module.setItem(key, text);
        }),
      remove: (key) => call(key, (module) => module.removeItem(key)),
    },
  };
}
