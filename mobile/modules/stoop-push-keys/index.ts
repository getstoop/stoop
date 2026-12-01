import { requireOptionalNativeModule } from "expo";

// A Web Push subscription's public half (RFC 8291), both base64url
// without padding: the P-256 public key as a 65-byte uncompressed point,
// and the 16-byte auth secret. The private key stays in the native
// module's keeping (the keychain on iOS, a sealed file on Android).
export type PushSubscriptionKeys = { p256dh: string; auth: string };

// StoopPushKeysModule.swift and StoopPushKeysModule.kt. An ID or a key
// is 1 to 64 letters, digits, "-" and "_", starting with a letter or
// digit. A call rejects with an error whose `code` is
// ERR_PUSH_KEYS_INVALID_NAME or ERR_PUSH_KEYS_FAILED, and on iOS also
// ERR_PUSH_KEYS_UNAVAILABLE (the build has no app group) or
// ERR_PUSH_KEYS_LOCKED (the phone has not been unlocked since it
// started).
export type NativePushKeys = {
  ensureKeys(id: string): Promise<PushSubscriptionKeys>;
  publicKey(id: string): Promise<string | null>;
  deleteKeys(id: string): Promise<void>;
  // The store the native side reads when a push arrives (the app
  // group's on iOS): a value is JSON text.
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  // iOS alone. The bundle ID, and the APNs environment the build was
  // signed for: read from its provisioning profile, production with none
  // (the App Store, TestFlight), sandbox on the simulator, "none" when
  // the profile grants no push. Never rejects.
  apnsTarget?(): Promise<{ appId: string; environment: "sandbox" | "production" | "none" }>;
  // Android alone. The package name, and whether the build was made
  // with a google-services.json, without which Firebase gives it no
  // token. Never rejects.
  fcmTarget?(): Promise<{ appId: string; configured: boolean }>;
};

// Null in a build made before the module was added.
// The app uses it through src/push/keys.ts.
export const nativePushKeys = requireOptionalNativeModule<NativePushKeys>("StoopPushKeys");
