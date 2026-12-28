// The seam between the web app and whatever is hosting it. In a browser
// or an installed PWA there is nothing behind it. The desktop shell
// injects window.stoop from its preload script, and the app feature-
// detects that object — never the user agent. Absent bridge means a
// browser. docs/architecture/desktop.md.

import { parseScreenShareMode, type ScreenShareMode } from "./screenShareMode";

// The contract level this app speaks. Bump together with
// internal/webui/bridge.go whenever StoopBridge changes.
export const BRIDGE = 9;

export type ShortcutName = "pushToTalk";

// Bridge 3. What this page is capturing, for the strip and the tray:
// api/capture.ts's state with the names already resolved, because the
// shell has no queries of its own.
export interface VoiceReport {
  kind: "joining" | "error" | "muted" | "mic" | "camera" | "screen";
  mic: boolean;
  camera: boolean;
  screen: boolean;
  // Bridge 4. For the shell's Voice menu.
  deafened: boolean;
  channel: string;
  space: string;
}

// Bridge 3. What the strip, the shell's voice popover and the tray ask of
// the page holding voice. Each is a state, not a toggle. "show" opens the
// channel; the shell has already brought this server forward. "leave" is
// the shell keeping one call at a time: voice started on another server.
export type VoiceAction =
  | "show"
  | "mute"
  | "unmute"
  // Bridge 4.
  | "deafen"
  | "undeafen"
  | "camera-on"
  | "camera-off"
  | "stop-screen"
  | "leave"
  // Bridge 6. One step of the call's volume each, not a state: the shell
  // cannot know the page's level, and a held key keeps stepping.
  | "volume-up"
  | "volume-down";

export interface StoopBridge {
  bridge: number;
  version: string;
  platform: "darwin" | "win32" | "linux";
  // The unread total for this server; the shell sums across servers.
  setBadge(count: number): void;
  // Global shortcuts the shell captured while the window was not
  // focused. Returns the unsubscribe.
  onShortcut(name: ShortcutName, handler: (down: boolean) => void): () => void;
  // Bridge 2. The theme the shell wears, whole: the shell chooses it in
  // its own settings and hands it to every server page, so the app
  // paints from the tokens and hides its own picker. Optional here
  // because a bridge-1 shell has neither, and the app then keeps its
  // own choice as a browser does.
  theme?: ShellTheme;
  onTheme?(handler: (theme: ShellTheme) => void): () => void;
  // Bridge 3. The app's one do not disturb switch, for every server it
  // holds (api/dndBridge.ts). Optional: a browser has no switch, and do not
  // disturb then lives in account settings alone.
  dnd?: ShellDnd;
  onDnd?(handler: (dnd: ShellDnd) => void): () => void;
  // Bridge 3. Whether App settings is letting desktop banners through —
  // off there silences them for every server at once. A function rather
  // than a value because the answer changes while the page is open and
  // the bridge copies values across once, at load; it is asked at the
  // moment a banner would fire.
  notificationsAllowed?(): boolean;
  // Bridge 5. Whether App settings is letting the voice join and leave
  // cues play — one switch for every server the app holds. A function
  // for the same reason as notificationsAllowed: it is asked at the
  // moment a cue would play. Absent, the page keeps its own choice as a
  // browser does (api/voiceCues.ts).
  voiceCuesAllowed?(): boolean;
  // Bridge 3. The shell draws the live indicator in its strip and tray,
  // so the page reports what it captures (null once out of voice) and
  // hides its own rail pill.
  setVoice?(report: VoiceReport | null): void;
  onVoiceAction?(handler: (action: VoiceAction) => void): () => void;
  // Bridge 7. The computer is in use: the shell calls the handler about
  // once a minute while it is, and never while it is idle. The page
  // reports that as use instead of its own input (api/activeReport.ts).
  // Returns the unsubscribe.
  onSystemActive?(handler: () => void): () => void;
  // Bridge 8. The mode chosen in the screen picker for the share it just
  // answered; "detail" where no picker was shown. Asked once
  // getDisplayMedia resolves (api/voice.ts).
  screenShareMode?(): Promise<ScreenShareMode>;
  // Bridge 9. Whether this server has unread messages anywhere the person
  // follows, alerting or not (core/alerts.ts hasUnread). The shell marks a
  // server with some, and no alerts, with a dot beside its name.
  setUnread?(unread: boolean): void;
}

// The shape of a theme, as the shell hands it over: no name, only what
// it is made of — every token of themes.css by its CSS name, applied as
// it is. A theme this build has never heard of renders the same as one
// it has.
export interface ShellTheme {
  scheme: "dark" | "light";
  tokens: Record<string, string>;
}

// The app's do not disturb switch: on or off, and when it ends, in epoch
// milliseconds, or null for no end. A switch whose end has passed is
// handed over as off.
export interface ShellDnd {
  on: boolean;
  until: number | null;
}

declare global {
  interface Window {
    stoop?: StoopBridge;
  }
}

export function bridge(): StoopBridge | undefined {
  return typeof window === "undefined" ? undefined : window.stoop;
}

export function isDesktop(): boolean {
  return bridge() !== undefined;
}

export function setBadge(count: number) {
  bridge()?.setBadge(count);
}

export function setUnread(unread: boolean) {
  bridge()?.setUnread?.(unread);
}

export function onShortcut(
  name: ShortcutName,
  handler: (down: boolean) => void,
): () => void {
  return bridge()?.onShortcut(name, handler) ?? (() => {});
}

// The theme the shell is wearing, or undefined outside a shell that
// owns the theme (a browser, a PWA, a bridge-1 shell).
export function shellTheme(): ShellTheme | undefined {
  const theme = bridge()?.theme;
  return theme && typeof theme === "object" ? theme : undefined;
}

export function onShellTheme(handler: (theme: ShellTheme) => void): () => void {
  return bridge()?.onTheme?.(handler) ?? (() => {});
}

// Where the desktop app's do not disturb switch stands, or undefined
// outside an app that has one. Defined also means the switch, not account
// settings, is where the person sets it.
export function shellDnd(): ShellDnd | undefined {
  const dnd = bridge()?.dnd;
  if (!dnd || typeof dnd !== "object" || typeof dnd.on !== "boolean")
    return undefined;
  return {
    on: dnd.on,
    until: typeof dnd.until === "number" ? dnd.until : null,
  };
}

export function onShellDnd(handler: (dnd: ShellDnd) => void): () => void {
  return bridge()?.onDnd?.(handler) ?? (() => {});
}

// Whether the shell is letting desktop banners through, right now. True
// everywhere that cannot say: a browser answers for itself through the
// Notification permission, and a shell too old to have the switch is not
// saying no.
export function shellNotifications(): boolean {
  return bridge()?.notificationsAllowed?.() ?? true;
}

// Where the shell's switch for the voice cues stands, or undefined
// outside a shell that has one — a browser, or a shell too old to say.
// Defined also means the switch, not this browser's storage, is where
// the person sets it.
export function shellVoiceCues(): boolean | undefined {
  const allowed = bridge()?.voiceCuesAllowed;
  return typeof allowed === "function" ? allowed() === true : undefined;
}

// Whether the shell draws the live indicator itself. Anywhere it does
// not — a browser, an older shell — the page keeps its rail pill.
export function shellDrawsVoice(): boolean {
  return typeof bridge()?.setVoice === "function";
}

// Bridge 4. The shell's Voice menu holds the mute and deafen keys, so
// they work from any server it has open; the page gives them up.
export function shellOwnsVoiceKeys(): boolean {
  return (bridge()?.bridge ?? 0) >= 4;
}

export function reportVoice(report: VoiceReport | null) {
  bridge()?.setVoice?.(report);
}

export function onShellVoiceAction(
  handler: (action: VoiceAction) => void,
): () => void {
  return bridge()?.onVoiceAction?.(handler) ?? (() => {});
}

// Bridge 7. Whether the shell says when the computer is in use. Where it
// does, the page reports that and not its own input.
export function shellReportsActive(): boolean {
  return typeof bridge()?.onSystemActive === "function";
}

export function onShellSystemActive(handler: () => void): () => void {
  return bridge()?.onSystemActive?.(handler) ?? (() => {});
}

// Bridge 8. Whether the shell's screen picker chooses the share's mode.
// Anywhere it does not, every share is Detail.
export function shellPicksShareMode(): boolean {
  return typeof bridge()?.screenShareMode === "function";
}

// The mode the picker chose for the share that just started: Detail
// for anything else, a refusal included.
export async function shellShareMode(): Promise<ScreenShareMode> {
  try {
    return parseScreenShareMode(await bridge()?.screenShareMode?.());
  } catch {
    return "detail";
  }
}
