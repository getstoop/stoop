import { Link, Navigate, useSearch } from "@tanstack/react-router";
import {
  useDiagHealthOnce,
  useInstanceStatus,
  useMe,
  useMyPermissions,
} from "../../api/queries";
import { useOpenUserReports } from "../../api/userReports";
import { ConfirmBanner } from "../../components/ConfirmBanner";
import { MenuButton } from "../../components/MenuButton";
import { SettingsFrame } from "../../components/SettingsFrame";
import { badgeCount } from "../../core/unreads";
import { Permission } from "../../gen/stoop/access/v1/access_pb";
import { CheckState } from "../../gen/stoop/instance/v1/diagnostics_pb";
import { AboutSection } from "./AboutSection";
import { BotPage } from "./BotPage";
import { CleanupSection } from "./CleanupSection";
import { Diagnostics } from "./Diagnostics";
import { EmailSection } from "./EmailSection";
import { IdentitySection } from "./IdentitySection";
import { IntegrationsSection } from "./IntegrationsSection";
import { LinkPreviewSetting } from "./LinkPreviewSetting";
import { LoginProvidersSection } from "./LoginProvidersSection";
import { OutdatedNotice } from "./OutdatedNotice";
import { PasswordSignInSection } from "./PasswordSignInSection";
import { PersonalTokensSetting } from "./PersonalTokensSetting";
import { ReachabilitySection } from "./ReachabilitySection";
import { RequireEmailSetting } from "./RequireEmailSetting";
import { RetentionSection } from "./RetentionSection";
import { ServerSection } from "./ServerSection";
import { SessionLifetimeSetting } from "./SessionLifetimeSetting";
import { SpacesSection } from "./SpacesSection";
import { StorageSection } from "./StorageSection";
import { UserReportsSection } from "./UserReportsSection";
import { UsersSection } from "./UsersSection";

// Server administration: the server's name, icon and description, who may
// create accounts and spaces, which build
// this is, the account list, every space on the server, how people reach
// the server, sign-in, outgoing email, the upload disk, link previews, and
// how the server is doing.
// Instance admins only; everyone else is sent home.

type Tab =
  | "server"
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

const TABS: { key: Tab; label: string }[] = [
  { key: "server", label: "Server" },
  { key: "accounts", label: "Accounts" },
  { key: "reports", label: "Reports" },
  { key: "spaces", label: "Spaces" },
  { key: "hosting", label: "Hosting" },
  { key: "login", label: "Login" },
  { key: "email", label: "Email" },
  { key: "storage", label: "Storage" },
  { key: "integrations", label: "Integrations" },
  { key: "previews", label: "Link previews" },
  { key: "diagnostics", label: "Diagnostics" },
];

export function AdminPage() {
  const { data: me } = useMe();
  const { data: permissions } = useMyPermissions();
  const { tab, bot } = useSearch({ strict: false }) as {
    tab?: Exclude<Tab, "server">;
    bot?: string;
  };
  const active: Tab = tab ?? "server";
  const admin = permissions?.includes(Permission.INSTANCE_READ) ?? false;
  const attention = useNeedsAttention(admin);
  // Reports about people go to those who manage accounts.
  const manages = permissions?.includes(Permission.INSTANCE_USERS_MANAGE);
  const { data: openReports } = useOpenUserReports(!!manages);
  const { data: status, isError: statusFailed } = useInstanceStatus();
  const tabs = manages ? TABS : TABS.filter((t) => t.key !== "reports");
  if (!me) return <div className="centered muted">Loading…</div>;
  if (!admin) return <Navigate to="/" replace />;
  if (active === "reports" && !manages) {
    return <Navigate to="/admin" replace />;
  }
  return (
    <SettingsFrame
      label="Server admin sections"
      head={
        <header className="profile-header">
          <MenuButton />
          <div>
            <h2>Server admin</h2>
            <p className="muted">Settings for this Stoop instance.</p>
          </div>
        </header>
      }
      // A bot's page heads itself with the bot.
      title={
        bot && active === "integrations"
          ? undefined
          : (tabs.find((t) => t.key === active)?.label ?? "Server")
      }
      hint={
        active === "reports"
          ? `People on ${status?.instanceName ?? "this server"} that someone has asked the admins to look at. The person reported is not told.`
          : undefined
      }
      tabs={tabs.map((t) => (
        <Link
          key={t.key}
          to="/admin"
          search={t.key === "server" ? {} : { tab: t.key }}
          activeOptions={{
            exact: true,
            // A bot's page is still Integrations.
            includeSearch: !(bot && t.key === "integrations"),
          }}
          className="settings-tab"
          data-tab={t.key}
        >
          {t.label}
          {t.key === "diagnostics" && attention && (
            <span className="tab-dot" role="img" aria-label="needs attention" />
          )}
          {t.key === "reports" && !!openReports?.length && (
            <span className="channel-badge">
              <span className="visually-hidden">, open: </span>
              {badgeCount(openReports.length)}
            </span>
          )}
        </Link>
      ))}
    >
      {active === "server" && (
        <>
          <OutdatedNotice />
          <IdentitySection />
          <ServerSection />
          <AboutSection />
        </>
      )}
      {active === "accounts" &&
        // The setting cards wait for the status they read, so they appear
        // at their final height and the list below doesn't jump. A status
        // that failed lets them in as they are, rather than wait for good;
        // they read it without asking again on mount, which would send
        // this back to loading and round again (useLoadedInstanceStatus).
        (status || statusFailed ? (
          <>
            <ConfirmBanner
              title="Confirm it's you to change roles or reset passwords."
              body="You'll be asked to log in again first. Everything else here works as usual."
              next="/admin?tab=accounts"
            />
            <PersonalTokensSetting />
            <RequireEmailSetting />
            <UsersSection meId={me.id} />
          </>
        ) : (
          <p className="muted">Loading…</p>
        ))}
      {active === "reports" && <UserReportsSection />}
      {active === "spaces" && <SpacesSection />}
      {active === "hosting" && <ReachabilitySection />}
      {active === "login" && (
        <>
          <ConfirmBanner
            title="Confirm it's you to change login settings."
            body="You'll be asked to log in again before changing these settings."
            next="/admin?tab=login"
          />
          <PasswordSignInSection />
          <SessionLifetimeSetting />
          <LoginProvidersSection />
        </>
      )}
      {active === "email" && (
        <>
          <ConfirmBanner
            title="Confirm it's you to change email settings."
            body="You'll be asked to log in again before changing these settings."
            next="/admin?tab=email"
          />
          <EmailSection />
        </>
      )}
      {active === "integrations" &&
        (bot ? <BotPage botId={bot} /> : <IntegrationsSection />)}
      {active === "previews" && <LinkPreviewSetting />}
      {active === "diagnostics" && <Diagnostics />}
      {active === "storage" && (
        <>
          <section className="card">
            <StorageSection />
          </section>
          <section className="card">
            <RetentionSection />
          </section>
          <section className="card">
            <CleanupSection />
          </section>
        </>
      )}
    </SettingsFrame>
  );
}

// Whether any health check is warn or danger, for the Diagnostics entry's
// dot. Off is a dependency not configured, never a warning.
function useNeedsAttention(enabled: boolean): boolean {
  const { data } = useDiagHealthOnce(enabled);
  return (
    data?.checks.some(
      (c) => c.state === CheckState.WARN || c.state === CheckState.DANGER,
    ) ?? false
  );
}
