import { Link, useSearch } from "@tanstack/react-router";
import { isDesktop, shellDnd } from "../../api/platform";
import { useInstanceStatus, useMe } from "../../api/queries";
import { useThemeStore } from "../../api/theme";
import { ConfirmBanner } from "../../components/ConfirmBanner";
import { SettingsFrame } from "../../components/SettingsFrame";
import { TERMS } from "../../core/terms";
import { InstanceRole } from "../../gen/stoop/auth/v1/auth_pb";
import { PasswordSignIn } from "../../gen/stoop/instance/v1/instance_pb";
import { AboutServerSection } from "./AboutServerSection";
import { AppearanceSection } from "./AppearanceSection";
import { BlockedSection } from "./BlockedSection";
import { DeleteAccountSection } from "./DeleteAccountSection";
import { DoNotDisturbSection } from "./DoNotDisturbSection";
import { EmailSection } from "./EmailSection";
import { LinkedAccountsSection } from "./LinkedAccountsSection";
import { LogoutButton } from "./LogoutButton";
import { MutesSection } from "./MutesSection";
import { NotificationsSection } from "./NotificationsSection";
import { OwnProfile } from "./OwnProfile";
import { PasswordForm } from "./PasswordForm";
import { PersonalTokensSection } from "./PersonalTokensSection";
import { ProfileHeader } from "./ProfileHeader";
import { PushToTalkSection } from "./PushToTalkSection";
import { SessionsSection } from "./SessionsSection";
import { TermsSection } from "./TermsSection";
import { VoiceSoundsSection } from "./VoiceSoundsSection";
import { VolumeKeysSection } from "./VolumeKeysSection";

// Your account, in seven sections under one header: who other people see
// (Profile: your profile page as they see it, with Edit profile on it), how Stoop looks to you (Appearance), what is allowed to
// interrupt you, do not disturb included (Notifications), how your mic
// behaves in a call (Voice), what you have silenced (Muted), and how you
// get in and who you keep out (Security, where the email address
// lives too), and the terms of use to read again (Terms, on every host).
// Log out is the last entry of the nav.
//
// Inside the desktop app, Appearance and — once the app has its own do not
// disturb switch — Notifications are set in its App settings and not
// offered here. That is decided by what the bridge hands over, never by
// "is this the desktop app". Voice is the exception: it holds the page's
// own key listeners, push to talk and the volume keys, which the desktop
// app takes over (it listens from any app itself), so it is hidden by
// isDesktop().

type Tab =
  | "profile"
  | "appearance"
  | "notifications"
  | "voice"
  | "muted"
  | "security"
  | "terms"
  | "about";

// About this server comes after the account's own six: what the server
// is and who runs it. Every host offers it.
const TABS: { key: Tab; label: string }[] = [
  { key: "profile", label: "Profile" },
  { key: "appearance", label: "Appearance" },
  { key: "notifications", label: "Notifications" },
  { key: "voice", label: "Voice" },
  { key: "muted", label: "Muted" },
  { key: "security", label: "Security" },
  { key: "terms", label: "Terms" },
  { key: "about", label: "About this server" },
];

export function ProfilePage() {
  const { data: me } = useMe();
  const { data: status } = useInstanceStatus();
  const shellTheme = useThemeStore((s) => s.shell);
  const search = useSearch({ strict: false }) as {
    tab?: Exclude<Tab, "profile">;
    linked?: string;
    error?: string;
  };
  // Inside a desktop app with its own do not disturb switch, every row of
  // the Notifications tab — do not disturb, banners, the voice cues — is
  // set in App settings.
  const shellOwnsNotifications = shellDnd() !== undefined;
  const tabs = TABS.filter(
    (t) =>
      (t.key !== "appearance" || !shellTheme) &&
      (t.key !== "notifications" || !shellOwnsNotifications) &&
      (t.key !== "voice" || !isDesktop()),
  );
  // A finished (or failed) provider link lands back here; it belongs to
  // Security, whichever tab the user left from.
  const asked: Tab =
    search.tab ?? (search.linked || search.error ? "security" : "profile");
  // A link to a tab this host does not offer lands on Profile rather than
  // on a heading with nothing under it.
  const active: Tab = tabs.some((t) => t.key === asked) ? asked : "profile";
  if (!me) {
    return <div className="centered muted">Loading…</div>;
  }
  // When password sign-in is restricted, only admins keep a password
  // (their fallback for a dead login provider).
  const passwordsAllowed =
    (status?.passwordSignIn ?? PasswordSignIn.EVERYONE) ===
      PasswordSignIn.EVERYONE || me.role === InstanceRole.ADMIN;
  return (
    <SettingsFrame
      label="Account sections"
      head={<ProfileHeader me={me} />}
      foot={<LogoutButton />}
      // Profile is the reader's own profile page, which heads itself.
      title={
        active === "profile"
          ? undefined
          : active === "terms"
            ? TERMS.title
            : tabs.find((t) => t.key === active)?.label
      }
      hint={
        active === "terms"
          ? "getstoop LLC's terms for using Stoop. They are the same on every server."
          : undefined
      }
      tabs={tabs.map((t) => (
        <Link
          key={t.key}
          to="/profile"
          search={t.key === "profile" ? {} : { tab: t.key }}
          // Which tab is lit is decided here
          activeOptions={{ exact: true, includeSearch: true }}
          aria-current={t.key === active ? "page" : undefined}
          className="settings-tab"
          data-tab={t.key}
        >
          {t.label}
        </Link>
      ))}
    >
      {active === "profile" && <OwnProfile me={me} />}
      {active === "appearance" && <AppearanceSection />}
      {active === "notifications" && (
        <section className="card">
          <DoNotDisturbSection />
          <NotificationsSection />
          <VoiceSoundsSection />
        </section>
      )}
      {active === "voice" && (
        <section className="card">
          <PushToTalkSection />
          <VolumeKeysSection />
        </section>
      )}
      {active === "muted" && <MutesSection />}
      {active === "security" && (
        <>
          {/* What works without confirming it's you comes first; below the
              banner, everything that waits for it, dimmed while it does. */}
          <SessionsSection />
          <BlockedSection />
          <ConfirmBanner
            title="Confirm it's you to change the settings below."
            body="You'll be asked to log in again before changing these security settings."
            next="/profile?tab=security"
          />
          {status?.emailEnabled && <EmailSection />}
          {passwordsAllowed && <PasswordForm hasPassword={me.hasPassword} />}
          <LinkedAccountsSection />
          <PersonalTokensSection />
          <DeleteAccountSection />
        </>
      )}
      {active === "terms" && <TermsSection />}
      {active === "about" && <AboutServerSection />}
    </SettingsFrame>
  );
}
