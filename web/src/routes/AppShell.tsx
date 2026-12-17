import { useQueryClient } from "@tanstack/react-query";
import {
  Link,
  Outlet,
  useNavigate,
  useParams,
  useRouter,
  useRouterState,
  useSearch,
} from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { useBlocked } from "../api/blocks";
import { chatClient } from "../api/clients";
import { useDirectMessages } from "../api/dms";
import { startDndBridge } from "../api/dndBridge";
import { openDrafts } from "../api/drafts";
import { watchEmailRequired } from "../api/emailRequired";
import { isSignedOut } from "../api/errors";
import { parseInviteCode } from "../api/invites";
import { useDndActive } from "../api/presence";
import {
  useActivityFlags,
  useEmailRequired,
  useMe,
  useMyPermissions,
  useSpaces,
  useUpdate,
} from "../api/queries";
import { MAX_SPACE_NAME, useCanCreateSpace } from "../api/spaces";
import { useOpenUserReports } from "../api/userReports";
import { startVoiceBridge } from "../api/voiceBridge";
import { startRealtime } from "../api/ws";
import { AddSpaceButton } from "../components/AddSpaceButton";
import { Announcer } from "../components/Announcer";
import { Avatar } from "../components/Avatar";
import { EmailGate } from "../components/EmailGate";
import {
  BellRingIcon,
  MessagesIcon,
  ServerAdminIcon,
  WifiIcon,
} from "../components/Icons";
import { LiveIndicator } from "../components/LiveIndicator";
import { closeDrawerOnLink } from "../components/MenuButton";
import { NavBackdrop } from "../components/NavBackdrop";
import { ScreenRecordingHost } from "../components/Recorder/ScreenRecordingHost";
import { RefreshNotice } from "../components/RefreshNotice";
import { SidePanel } from "../components/SidePanel";
import { SpaceIcon } from "../components/SpaceIcon";
import { TermsGate } from "../components/TermsGate";
import { Tooltip } from "../components/Tooltip";
import { dmUnreadTotal } from "../core/dms";
import { presenceClass, presenceLabel } from "../core/presence";
import { termsGate } from "../core/terms";
import { badgeCount } from "../core/unreads";
import { Permission } from "../gen/stoop/access/v1/access_pb";
import { useConnectionStore } from "../stores/connection";
import { prompt } from "../stores/dialogs";
import { useLayoutStore } from "../stores/layout";
import {
  activityMark as markOf,
  railActivityTarget,
  type TabSearch,
} from "./Activity/cards";
import { readingPlace } from "./Activity/readingPlace";

// AppShell guards every authenticated route: it verifies the session,
// asks for the terms of use, and, where this server requires one, for an
// email address, before anything of the app mounts. Shell, the app itself,
// starts only once all have passed, so nothing connects or loads behind
// the login redirect or either gate.
export function AppShell() {
  const { data: me, isLoading, error } = useMe();
  const { data: emailRequired } = useEmailRequired();
  const queryClient = useQueryClient();
  // Only the server saying there is no session signs a person out; any
  // other failure is retried by the me query (api/queries.ts).
  const signedOut = isSignedOut(error);
  const navigate = useNavigate();
  const router = useRouter();

  useEffect(() => {
    if (!signedOut) return;
    // Remember where we were headed (e.g. /join/<code>) so login can bring
    // us back. The location is read once here, not subscribed to: this
    // shell stays mounted while the transition to /login is in flight, and
    // reacting to that intermediate location would loop, nesting the
    // redirect param each time.
    const { pathname, searchStr } = router.state.location;
    const here = pathname + searchStr;
    const wantsRedirect = here !== "/" && !pathname.startsWith("/login");
    navigate({
      to: "/login",
      search: wantsRedirect ? { redirect: here } : {},
      replace: true,
    });
  }, [signedOut, navigate, router]);

  // A call refused for want of an email address (the rule turned on while
  // the app is open) asks GetMe again, which brings up the email step.
  useEffect(() => watchEmailRequired(queryClient), [queryClient]);

  // Whether the terms step or the app has been on screen, so the email
  // step knows it replaced something (focus went with it) rather than
  // opening a fresh page load.
  const settled = !!me && !signedOut;
  const shownBefore = useRef(false);
  const replacing = shownBefore.current;
  useEffect(() => {
    if (settled) shownBefore.current = true;
  });

  if (isLoading || signedOut || !me) {
    return (
      <div className="centered muted">
        {error && !signedOut ? "Can't reach the server. Retrying…" : "Loading…"}
      </div>
    );
  }

  const terms = termsGate(me.acceptedTermsVersion);
  if (terms !== "accepted") return <TermsGate changed={terms === "changed"} />;
  if (emailRequired) return <EmailGate replacing={replacing} />;
  // Keyed on who is signed in, so another account starts everything
  // afresh, and not on the user object, which do not disturb and profile
  // edits replace without anyone signing in or out.
  return <Shell key={me.id} />;
}

// The signed-in app: it owns the realtime connection's lifecycle and
// renders the space rail.
function Shell() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const drawerOpen = useLayoutStore((s) => s.drawerOpen);

  // Connected as the shell mounts, with the pages' first queries; those
  // that land before the gateway's Ready are refetched (api/ws.ts).
  useEffect(() => startRealtime(queryClient), [queryClient]);

  useEffect(
    () =>
      startVoiceBridge(queryClient, (spaceId, channelId) =>
        navigate({
          to: "/s/$spaceId/c/$channelId",
          params: { spaceId, channelId },
        }),
      ),
    [queryClient, navigate],
  );

  useEffect(() => startDndBridge(queryClient), [queryClient]);

  // Signing out closes the draft store (api/drafts.ts); the next sign-in,
  // which may be within the same page load, opens it again here.
  useEffect(() => openDrafts(), []);

  // Held for the session: the realtime client reads it off the cache to
  // leave a blocked author's mention out of the badges (api/ws.ts).
  useBlocked(true);

  return (
    <>
      <div className={`app-shell ${drawerOpen ? "drawer-open" : ""}`}>
        <SpaceRail />
        <NavBackdrop />
        <Outlet />
        <SidePanel />
        <Announcer />
      </div>
      {/* Beside the shell, not in it: on a narrow screen an open side
          panel makes the shell's other children inert, and a recording's
          Stop must still work. */}
      <ScreenRecordingHost />
      {/* Beside the shell for the same reason: Refresh must stay
          reachable. */}
      <RefreshNotice />
    </>
  );
}

function SpaceRail() {
  const queryClient = useQueryClient();
  const { data: spaces } = useSpaces();
  const { data: me } = useMe();
  const { data: permissions } = useMyPermissions();
  const { data: update } = useUpdate(
    permissions?.includes(Permission.INSTANCE_READ) ?? false,
  );
  // Cases about people waiting for a server admin: a dot on Server admin.
  const { data: openUserReports } = useOpenUserReports(
    permissions?.includes(Permission.INSTANCE_USERS_MANAGE) ?? false,
  );
  const peopleReported = (openUserReports?.length ?? 0) > 0;
  // Activity's dot: red for something addressed to the reader in either
  // tab, white for a thread unread; the space pills' badges below are the
  // server's alert counts.
  const activityFlags = useActivityFlags();
  const activityMark = markOf(
    !!activityFlags &&
      (activityFlags.forYouAlert || activityFlags.threadsAlert),
    !!activityFlags?.threadsUnread,
  );
  // Under /activity the space in the path is what a card opened, so
  // Activity stays lit and no space does. The link carries the channel
  // or conversation open now into Activity, and the tab within it.
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const inActivity =
    pathname === "/activity" || pathname.startsWith("/activity/");
  const { tab } = useSearch({ strict: false }) as { tab?: TabSearch };
  const activityTarget = railActivityTarget(pathname);
  // Direct messages: a badge counting the messages the rows count
  // (api/dms.ts → dmUnreadTotal). No unread tab: every unread message
  // counts, so the badge is always there when the tab would be.
  const { data: dms } = useDirectMessages();
  const dmAlerts = dmUnreadTotal(dms);
  const canCreateSpace = useCanCreateSpace();
  const { spaceId } = useParams({ strict: false }) as { spaceId?: string };
  const status = useConnectionStore((s) => s.status);
  const onDnd = useDndActive(me);
  const connected = status === "connected";
  const navigate = useNavigate();

  const createSpace = () =>
    prompt({
      title: "New space",
      label: "Space name",
      action: "Create",
      maxLength: MAX_SPACE_NAME,
      submit: async (name) => {
        const res = await chatClient.createSpace({ name });
        await queryClient.invalidateQueries({ queryKey: ["spaces"] });
        if (res.space && res.defaultChannel) {
          navigate({
            to: "/s/$spaceId/c/$channelId",
            params: {
              spaceId: res.space.id,
              channelId: res.defaultChannel.id,
            },
          });
        }
      },
    });

  const joinSpace = () =>
    prompt({
      title: "Join a space",
      label: "Invite code or link",
      action: "Join",
      submit: async (input) => {
        const code = parseInviteCode(input);
        if (!code) throw new Error("That isn't an invite code or link.");
        const res = await chatClient.joinSpace({ code });
        await queryClient.invalidateQueries({ queryKey: ["spaces"] });
        if (res.space) {
          navigate({ to: "/s/$spaceId", params: { spaceId: res.space.id } });
        }
      },
    });

  const profileLabel = me ? `${me.displayName} — profile` : "Profile";

  return (
    <nav className="space-rail">
      <div className="space-rail-top">
        <LiveIndicator placement="rail" />
        {/* Not a space, so not in the spaces list: DMs sit above it. */}
        <Tooltip text="Direct messages" side="right" describes={false}>
          <Link
            to="/dm"
            className="space-pill add dms"
            activeProps={{ className: "space-pill add dms active" }}
            aria-label="Direct messages"
          >
            <MessagesIcon />
            {dmAlerts > 0 && (
              <span className="pill-badge">{badgeCount(dmAlerts)}</span>
            )}
          </Link>
        </Tooltip>
        <span className="rail-divider" aria-hidden="true" />
        <div className="space-rail-list">
          {spaces?.map((space) => (
            <Tooltip
              key={space.id}
              text={space.name}
              detail={space.description}
              side="right"
            >
              <Link
                to="/s/$spaceId"
                params={{ spaceId: space.id }}
                className={`space-pill ${space.id === spaceId && !inActivity ? "active" : ""} ${space.muted ? "muted" : ""}`}
                aria-label={space.name}
              >
                <SpaceIcon name={space.name} fileId={space.iconFileId} />
                {/* A muted space draws nothing: no badge, no tab, dimmed
                    like a muted channel row (the server's count already
                    applies the mute; the guard covers one made a moment
                    ago). Otherwise the tab and the badge are independent:
                    unread anywhere draws the tab at the rail's edge,
                    messages addressed to you draw the count on top. The
                    open space's accent bar (app-shell.css) covers its
                    tab. */}
                {!space.muted && space.hasUnread && (
                  <span className="pill-dot" title="Unread messages" />
                )}
                {!space.muted && space.alertCount > 0 && (
                  <span className="pill-badge">
                    {badgeCount(space.alertCount)}
                  </span>
                )}
              </Link>
            </Tooltip>
          ))}
          {/* Set apart from the spaces by a hairline, which has nothing
              to part when there are none. */}
          {!!spaces?.length && (
            <span className="rail-divider" aria-hidden="true" />
          )}
          <AddSpaceButton
            canCreate={canCreateSpace}
            onCreate={createSpace}
            onJoin={joinSpace}
          />
        </div>
      </div>
      <div
        className="space-rail-footer"
        onClickCapture={(e) => {
          // Activity's list is the drawer's sidebar on a phone, so opening
          // it leaves the drawer open; a card picked there closes it.
          if ((e.target as HTMLElement).closest(".space-pill.activity")) return;
          closeDrawerOnLink(e);
        }}
      >
        <Tooltip text={`Realtime: ${status}`} side="right" describes={false}>
          <span
            className={`status-icon ${status}`}
            role="img"
            aria-label={`Realtime connection: ${status}`}
          >
            <WifiIcon />
          </span>
        </Tooltip>
        <Tooltip text="Activity" side="right" describes={false}>
          <Link
            {...activityTarget}
            search={{ tab: inActivity ? tab : undefined }}
            onClick={(e) => {
              // Someone reading back in the channel keeps their place: the
              // channel opens beside Activity at the message they were on.
              // A new tab or window (a modifier, another button) opens the
              // link as it is.
              const modified = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;
              if (e.button !== 0 || modified) return;
              if (inActivity || activityTarget.to === "/activity") return;
              const at = readingPlace();
              if (!at) return;
              e.preventDefault();
              navigate({ ...activityTarget, search: { at } });
            }}
            className={`space-pill add activity ${inActivity ? "active" : ""}`}
            // The link's name is its label, so the dot is said there, as
            // Server admin says what its dot means.
            aria-label={
              activityMark ? "Activity — Unread messages" : "Activity"
            }
          >
            <BellRingIcon />
            {/* Something for you: a red dot where the space pills' counts
                sit. A thread unread: the space pills' unread tab. */}
            {activityMark === "alert" && (
              <span className="pill-alert" title="Unread messages" />
            )}
            {activityMark === "unread" && (
              <span className="pill-dot" title="Unread messages" />
            )}
          </Link>
        </Tooltip>
        {permissions?.includes(Permission.INSTANCE_READ) && (
          <Tooltip text="Server admin" side="right" describes={false}>
            <Link
              to="/admin"
              className="space-pill add"
              activeProps={{ className: "space-pill add active" }}
              aria-label={[
                "Server admin",
                peopleReported && "people reported",
                update?.outdated && "this server is no longer supported",
              ]
                .filter(Boolean)
                .join(" — ")}
            >
              <ServerAdminIcon />
              {(peopleReported || update?.outdated) && (
                <span
                  className={`pill-dot corner ${peopleReported ? "danger" : "warn"}`}
                  aria-hidden="true"
                />
              )}
            </Link>
          </Tooltip>
        )}
        <Tooltip text={profileLabel} side="right" describes={false}>
          <Link
            to="/profile"
            className="space-pill avatar"
            activeProps={{ className: "space-pill avatar active" }}
            aria-label={profileLabel}
          >
            {me ? (
              <Avatar name={me.displayName} fileId={me.avatarFileId}>
                <span
                  className={`online-dot ${presenceClass(connected, onDnd)}`}
                  role="img"
                  aria-label={`You're ${presenceLabel(connected, onDnd)}`}
                />
              </Avatar>
            ) : (
              "…"
            )}
          </Link>
        </Tooltip>
      </div>
    </nav>
  );
}
