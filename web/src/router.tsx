import {
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { safeRedirect } from "./api/safeRedirect";
import { ActivityLayout } from "./routes/Activity";
import { ActivityIndex } from "./routes/Activity/ActivityIndex";
import {
  type TabSearch,
  tabFromSearch,
  tabSearch,
} from "./routes/Activity/cards";
import { AdminPage } from "./routes/Admin";
import { AppShell } from "./routes/AppShell";
import { ChannelView } from "./routes/Channel";
import { ConfirmPage } from "./routes/Confirm";
import { ConfirmEmailPage } from "./routes/ConfirmEmail";
import { DesktopAuthCompletePage } from "./routes/DesktopAuthComplete";
import { DesktopAuthReturnPage } from "./routes/DesktopAuthReturn";
import { DMLayout } from "./routes/DirectMessages";
import { DMIndex } from "./routes/DirectMessages/DMIndex";
import { EventsPage } from "./routes/Events";
import { ForgotPasswordPage } from "./routes/ForgotPassword";
import { HomePage } from "./routes/Home";
import { JoinPage } from "./routes/Join";
import { LoginPage } from "./routes/Login";
import { ProfilePage } from "./routes/Profile";
import { ResetPasswordPage } from "./routes/ResetPassword";
import { Root } from "./routes/Root";
import { SearchPage } from "./routes/Search";
import { SetupPage } from "./routes/Setup";
import { SpaceDesktopPage, SpaceIndex, SpaceLayout } from "./routes/Space";
import { SpaceSettingsPage } from "./routes/SpaceSettings";
import { AppChannelPage } from "./routes/Studio/AppChannels";
import { UserProfilePage } from "./routes/UserProfilePage";

const rootRoute = createRootRoute({ component: Root });

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  component: LoginPage,
  // Return the key explicitly even when rejected: a route's search is
  // merged over its parent's raw search, so omitting the key would let the
  // unvalidated value through.
  validateSearch: (
    search: Record<string, unknown>,
  ): { redirect?: string; error?: string; password?: "1" } => ({
    redirect: safeRedirect(search.redirect),
    // A failed provider sign-in redirects back with a short error code.
    error:
      typeof search.error === "string" && search.error !== ""
        ? search.error.slice(0, 40)
        : undefined,
    // Shows the password form when the server hides it (admins' fallback).
    password: search.password === "1" ? "1" : undefined,
  }),
});

// Where the desktop shell's stoop://auth hand-back lands, with the code
// the server minted (web/src/api/desktopAuth.ts). Outside the shell
// nothing ever links here.
const desktopAuthRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/auth/desktop/complete",
  component: DesktopAuthCompletePage,
  validateSearch: (search: Record<string, unknown>): { code?: string } => ({
    code:
      typeof search.code === "string" && search.code !== ""
        ? search.code.slice(0, 512)
        : undefined,
  }),
});

// Where the provider round trip ends, in the system browser: the page
// that fires the deep link back to the app. ?code= on a round trip that
// worked, ?error= on one that did not, ?link=1 when it was a link.
const desktopReturnRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/auth/desktop/return",
  component: DesktopAuthReturnPage,
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    code?: string;
    error?: string;
    provider?: string;
    link?: "1";
    reauth?: "1";
  } => ({
    code:
      typeof search.code === "string" && search.code !== ""
        ? search.code.slice(0, 512)
        : undefined,
    error:
      typeof search.error === "string" && search.error !== ""
        ? search.error.slice(0, 40)
        : undefined,
    // Which provider ran, so the page can offer to sign in here instead.
    provider:
      typeof search.provider === "string" && search.provider !== ""
        ? search.provider.slice(0, 40)
        : undefined,
    // A link rather than a sign-in: different wording, and failures go
    // back to the profile page.
    link: search.link === "1" ? "1" : undefined,
    // A reauth: its failures go back to the confirm page.
    reauth: search.reauth === "1" ? "1" : undefined,
  }),
});

// "Confirm it's you": signing in again in place, before a change that
// needs a recent sign-in. ?next= is where to go back to; ?error= is a
// provider round trip that didn't confirm.
const confirmRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/confirm",
  component: ConfirmPage,
  validateSearch: (
    search: Record<string, unknown>,
  ): { next?: string; error?: string } => {
    const next = safeRedirect(search.next);
    return {
      next: next?.startsWith("/confirm") ? undefined : next,
      error:
        typeof search.error === "string" && search.error !== ""
          ? search.error.slice(0, 40)
          : undefined,
    };
  },
});

// Where an email's confirmation link lands; public, so it works signed
// in or out.
const confirmEmailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/confirm-email",
  component: ConfirmEmailPage,
  validateSearch: (search: Record<string, unknown>): { token?: string } => ({
    token:
      typeof search.token === "string" && search.token !== ""
        ? search.token.slice(0, 512)
        : undefined,
  }),
});

// Asking for a reset link, and where the email's link lands; public, so
// they work signed in or out.
const forgotPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/forgot-password",
  component: ForgotPasswordPage,
});

const resetPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reset-password",
  component: ResetPasswordPage,
  validateSearch: (search: Record<string, unknown>): { token?: string } => ({
    token:
      typeof search.token === "string" && search.token !== ""
        ? search.token.slice(0, 512)
        : undefined,
  }),
});

// First-run setup: on a fresh instance, and for the admin who started it
// until they finish (routes/Setup/progress.ts).
const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/setup",
  component: SetupPage,
});

// Pathless layout: every route beneath it is auth-guarded by AppShell.
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "app",
  component: AppShell,
});

const homeRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/",
  component: HomePage,
});

const adminRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin",
  component: AdminPage,
  // ?tab=accounts (the account list) / ?tab=reports (reports about
  // people) / ?tab=spaces (every space on the
  // server) / ?tab=hosting (how people reach the server) / ?tab=login
  // (sign-in providers) / ?tab=storage (uploads) / ?tab=previews (link
  // previews) / ?tab=diagnostics (health and load) / ?tab=reports (cases
  // about people) / ?tab=integrations&bot=<id> (one bot's page).
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    tab?:
      | "accounts"
      | "reports"
      | "spaces"
      | "hosting"
      | "login"
      | "email"
      | "storage"
      | "integrations"
      | "previews"
      | "diagnostics";
    // With tab=integrations: one bot's page.
    bot?: string;
  } => ({
    tab:
      search.tab === "accounts" ||
      search.tab === "reports" ||
      search.tab === "spaces" ||
      search.tab === "hosting" ||
      search.tab === "login" ||
      search.tab === "email" ||
      search.tab === "storage" ||
      search.tab === "integrations" ||
      search.tab === "previews" ||
      search.tab === "diagnostics"
        ? search.tab
        : undefined,
    bot:
      search.tab === "integrations" && typeof search.bot === "string"
        ? search.bot
        : undefined,
  }),
});

// Activity: the cards in the sidebar slot, the place a card opened (or
// the channel that was open when Activity was) via Outlet. ?tab=threads
// or ?tab=reactions picks that tab; For you is the default.
const activityRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/activity",
  component: ActivityLayout,
  validateSearch: (search: Record<string, unknown>): { tab?: TabSearch } => ({
    tab: tabSearch(tabFromSearch(search.tab as string | undefined)),
  }),
});

const activityIndexRoute = createRoute({
  getParentRoute: () => activityRoute,
  path: "/",
  component: ActivityIndex,
});

const profileRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/profile",
  component: ProfilePage,

  validateSearch: (
    search: Record<string, unknown>,
  ): {
    tab?:
      | "appearance"
      | "notifications"
      | "voice"
      | "muted"
      | "security"
      | "terms"
      | "about";
    linked?: string;
    error?: string;
    // The Profile section with its fields open: where Edit profile on
    // the reader's own card lands.
    edit?: true;
  } => ({
    edit: search.edit === true || search.edit === "true" ? true : undefined,
    tab:
      search.tab === "appearance" ||
      search.tab === "notifications" ||
      search.tab === "voice" ||
      search.tab === "muted" ||
      search.tab === "security" ||
      search.tab === "terms" ||
      search.tab === "about"
        ? search.tab
        : undefined,
    linked:
      typeof search.linked === "string" && search.linked !== ""
        ? search.linked.slice(0, 40)
        : undefined,
    error:
      typeof search.error === "string" && search.error !== ""
        ? search.error.slice(0, 40)
        : undefined,
  }),
});

const joinRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/join/$code",
  component: JoinPage,
  // ?space=<name> is a display-only hint carried in shared links.
  validateSearch: (search: Record<string, unknown>): { space?: string } => ({
    space: typeof search.space === "string" ? search.space : undefined,
  }),
});

// Direct messages: a list, and conversations rendered by the same
// ChannelView as space channels (spaceId absent → "").
const dmRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/dm",
  component: DMLayout,
});

const dmIndexRoute = createRoute({
  getParentRoute: () => dmRoute,
  path: "/",
  component: DMIndex,
});

// ?m=<id> opens a channel around a message; ?t=<root> opens that thread in
// the side panel, which then takes both out of the address
// (components/SidePanel/links.ts). ?at=<id> opens around a message without
// flashing it: the place a reader was at, carried into Activity.
function channelSearch(search: Record<string, unknown>): {
  m?: string;
  t?: string;
  at?: string;
} {
  const text = (value: unknown) =>
    typeof value === "string" && value !== "" ? value : undefined;
  return { m: text(search.m), t: text(search.t), at: text(search.at) };
}

// What a card opens, beside the Activity list: a conversation, or a
// channel (its space kept in the path, which ChannelView reads).
const activityDmRoute = createRoute({
  getParentRoute: () => activityRoute,
  path: "/dm/$channelId",
  component: ChannelView,
  validateSearch: channelSearch,
});

const activityChannelRoute = createRoute({
  getParentRoute: () => activityRoute,
  path: "/s/$spaceId/c/$channelId",
  component: ChannelView,
  validateSearch: channelSearch,
});

const dmChannelRoute = createRoute({
  getParentRoute: () => dmRoute,
  path: "/$channelId",
  component: ChannelView,
  validateSearch: channelSearch,
});

// Someone's profile page beside the conversation list: where a card
// opened outside any space leads.
const dmProfileRoute = createRoute({
  getParentRoute: () => dmRoute,
  path: "/u/$userId",
  component: UserProfilePage,
});

const spaceRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/s/$spaceId",
  component: SpaceLayout,
});

const appChannelRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "/apps/$appId",
  component: AppChannelPage,
});

const spaceDesktopRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "/desktop",
  component: SpaceDesktopPage,
});

const spaceIndexRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "/",
  component: SpaceIndex,
});

// Someone's profile page beside the space's channel list.
const spaceProfileRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "/u/$userId",
  component: UserProfilePage,
});

// Space settings sits beside the space layout, not inside it: its nav
// column takes the channel sidebar's place (components/SettingsFrame).
// ?tab= picks the section; none is General.
const SPACE_SETTINGS_TABS = [
  "channels",
  "members",
  "groups",
  "invites",
  "reports",
  "banned",
  "integrations",
  "owner",
] as const;
const spaceSettingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/s/$spaceId/settings",
  component: SpaceSettingsPage,
  validateSearch: (
    search: Record<string, unknown>,
  ): { tab?: (typeof SPACE_SETTINGS_TABS)[number] } => ({
    tab: SPACE_SETTINGS_TABS.find((t) => t === search.tab),
  }),
});

// Message search within the space. ?q= is the query; ?c= the channel it
// was opened from, which Close returns to.
const spaceSearchRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "/search",
  component: SearchPage,
  validateSearch: (
    search: Record<string, unknown>,
  ): { q?: string; c?: string } => ({
    q:
      typeof search.q === "string" && search.q !== ""
        ? search.q.slice(0, 200)
        : undefined,
    c: typeof search.c === "string" && search.c !== "" ? search.c : undefined,
  }),
});

// The space's events that are live or still to come, opened from the
// Events button in the sidebar's action row.
const spaceEventsRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "/events",
  component: EventsPage,
});

const channelRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "/c/$channelId",
  component: ChannelView,
  // ?m=<messageId> opens the channel around that message (activity,
  // shared links) instead of at the newest one; ?t=<rootId> opens a thread.
  validateSearch: channelSearch,
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  setupRoute,
  desktopAuthRoute,
  desktopReturnRoute,
  confirmEmailRoute,
  confirmRoute,
  forgotPasswordRoute,
  resetPasswordRoute,
  appRoute.addChildren([
    homeRoute,
    adminRoute,
    activityRoute.addChildren([
      activityIndexRoute,
      activityDmRoute,
      activityChannelRoute,
    ]),
    profileRoute,
    joinRoute,
    dmRoute.addChildren([dmIndexRoute, dmProfileRoute, dmChannelRoute]),
    spaceSettingsRoute,
    spaceRoute.addChildren([
      spaceIndexRoute,
      spaceDesktopRoute,
      appChannelRoute,
      spaceSearchRoute,
      spaceEventsRoute,
      spaceProfileRoute,
      channelRoute,
    ]),
  ]),
]);

export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
