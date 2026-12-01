import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { nativePushKeys } from "../../modules/stoop-push-keys";
import { type PushRecord, parseRecord } from "./record";
import type { PushTargetInfo } from "./subscriber";

// What the subscriber (subscriber.ts) is given from the phone itself.

// The relay set at build time (STOOP_PUSH_RELAY_URL, app.config.js), or
// null: then the app registers for no push at all.
export function relayUrl(): string | null {
  const url = (Constants.expoConfig?.extra as { pushRelayUrl?: unknown } | undefined)?.pushRelayUrl;
  return typeof url === "string" && url.startsWith("http") ? url : null;
}

// Push is on wherever the build has the native module.
export const pushSupported = nativePushKeys !== null;

export async function notificationsAllowed(): Promise<boolean> {
  try {
    return (await Notifications.getPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

// This phone's token from its platform's push service (not an Expo push
// token), used as given: on iOS the APNs device token, hex; on Android
// the FCM registration token. The platform may never answer (no
// network, a simulator that can't register), so it is given a while and
// no more.
const TOKEN_TIMEOUT_MS = 20000;

export async function deviceToken(): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("the platform gave no device token")), TOKEN_TIMEOUT_MS);
  });
  try {
    const token = await Promise.race([Notifications.getDevicePushTokenAsync(), timeout]);
    if (typeof token.data !== "string" || token.data === "") throw new Error("no device token");
    return token.data;
  } finally {
    clearTimeout(timer);
  }
}

// What the build was made for (the native module's apnsTarget or
// fcmTarget). A build without the function answers as one with no push.
export async function pushTarget(): Promise<PushTargetInfo> {
  if (Platform.OS === "android") {
    const target = await nativePushKeys?.fcmTarget?.();
    return { platform: "fcm", appId: target?.appId ?? "", configured: target?.configured ?? false };
  }
  const target = await nativePushKeys?.apnsTarget?.();
  const environment = !target || target.environment === "none" ? null : target.environment;
  return { platform: "apns", appId: target?.appId ?? "", environment };
}

// Each server's record in expo-secure-store beside its session token
// (api/servers.ts): the app's own store for what it keeps per server,
// the keychain on iOS, with the same device-only class, and encrypted
// shared preferences on Android, which has no such option.
const recordKey = (id: string) => `push.${id}`;
const OPTIONS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export const pushRecords = {
  get: async (id: string): Promise<PushRecord | null> => parseRecord(await SecureStore.getItemAsync(recordKey(id), OPTIONS)),
  set: (id: string, record: PushRecord) => SecureStore.setItemAsync(recordKey(id), JSON.stringify(record), OPTIONS),
  remove: (id: string) => SecureStore.deleteItemAsync(recordKey(id), OPTIONS),
};
