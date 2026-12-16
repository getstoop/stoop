import { activityEntryKey, activityVerb } from "../core/activity";
import {
  type ActivityItem,
  ActivityKind,
} from "../gen/stoop/chat/v1/activity_pb";
import { isDesktop, shellNotifications } from "./platform";

// Desktop banners: the browser's Notification API, and the rules for when
// a banner is worth firing. The feed itself lives in activity.ts.

// "Attention" means the user would see a change on screen right now: the
// tab is visible AND the window is focused. Two windows side by side are
// both visible, but only one has focus — the other should get an alert.
export function hasAttention(): boolean {
  return document.visibilityState === "visible" && document.hasFocus();
}

export function desktopNotificationsSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

export type DesktopPermission =
  | NotificationPermission
  | "unsupported"
  | "insecure";

// Browsers only expose the Notification API on HTTPS or localhost; over
// plain HTTP (e.g. a LAN IP) the request silently fails, so say so. The
// desktop shell grants the permission itself and reaches a LAN server
// over plain HTTP, so neither rule applies there.
export function desktopPermission(): DesktopPermission {
  if (!desktopNotificationsSupported()) return "unsupported";
  if (isDesktop()) return "granted";
  if (!window.isSecureContext) return "insecure";
  return Notification.permission;
}

export async function requestDesktopPermission(): Promise<DesktopPermission> {
  const state = desktopPermission();
  if (state !== "default") return state;
  return Notification.requestPermission();
}

// Shows a desktop notification for an activity item (whether or not this
// window is focused — a native banner is still the clearest cue) unless
// the caller says to keep quiet (Do not disturb, a muted space, a DM being
// read as it arrives). Clicking it focuses the tab and jumps there. A
// report's banner says who reported a message and in which space
// (placeName), never what the message said, as its push does; a person
// report's says who reported a person and the server's name (placeName),
// never whom.
export function maybeDesktopNotify(
  item: ActivityItem,
  path: string,
  quiet = false,
  placeName = "",
) {
  if (desktopPermission() !== "granted") return;
  if (quiet) return;
  const who = item.actor?.displayName || item.actor?.username || "Someone";
  showDesktopNotification(
    `${who} ${activityVerb(item.kind)}`,
    item.kind === ActivityKind.REPORT || item.kind === ActivityKind.USER_REPORT
      ? placeName
      : item.preview,
    activityEntryKey(item),
    path,
  );
}

// Fires a sample so the user can confirm the browser/OS plumbing works.
export function sendTestDesktopNotification() {
  showDesktopNotification(
    "Stoop notifications are working",
    "This is what a mention looks like.",
    "test",
    location.pathname,
  );
}

function showDesktopNotification(
  title: string,
  body: string,
  tag: string,
  path: string,
) {
  if (desktopPermission() !== "granted") return;
  // A shell holds several servers at once, so the switch that silences
  // banners is the app's rather than any one page's. The permission is
  // still granted; the app is choosing not to spend it.
  if (!shellNotifications()) return;
  // The tag is the place's key (core activityEntryKey): one banner per
  // conversation or thread in the tray, each message's replacing the
  // last, and renotify makes the replacement alert again where supported,
  // so a banner still fires per message (messaging.md → One item per
  // message).
  const options: NotificationOptions & { renotify?: boolean } = {
    body,
    tag,
    renotify: true,
    icon: "/icon-192.png",
    badge: "/badge-96.png",
  };
  const note = new Notification(title, options);
  // The router, never location.assign: leaving the page would end a voice
  // call, which lives in it. Loaded here rather than imported, since the
  // router imports the routes that import this.
  note.onclick = async () => {
    window.focus();
    note.close();
    // Already there, at its own address or opened inside Activity.
    const here = location.pathname.replace(/^\/activity(?=\/(s|dm)\/)/, "");
    if (here === path) return;
    const { router } = await import("../router");
    // A path may carry a query (a report's, to its settings tab).
    const [to, query] = path.split("?");
    await router.navigate({
      to,
      search: query ? Object.fromEntries(new URLSearchParams(query)) : {},
    });
  };
}
