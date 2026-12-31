import type { GetInstanceStatusResponse } from "@stoop/gen/stoop/instance/v1/instance_pb";
import { PasswordSignIn, RegistrationPolicy } from "@stoop/gen/stoop/instance/v1/instance_pb";
import { type Href, Stack, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { instanceClient } from "../../api/clients";
import { identityOf } from "../../api/identity";
import { INVITE_STOPPED, inviteCodeOf, joinWithInvite } from "../../api/invites";
import { resetOffered } from "../../api/passwordReset";
import { hostOf } from "../../api/probe";
import {
  createAccount,
  signInErrorText,
  signInWithPassword,
  signInWithProvider,
} from "../../api/signIn";
import { useKeyboardHeight } from "../../hooks/useKeyboardHeight";
import ServerPill from "../../components/ServerPill";
import ServerTile from "../../components/ServerTile";
import { keepLink } from "../../links/linkAfterSignIn";
import { sharedLink } from "../../links/sharedLink";
import { useServers } from "../../servers";
import { type Theme, tokens, useTheme } from "../../theme";
import ModeToggle, { type Mode } from "./ModeToggle";
import PasswordForm from "./PasswordForm";
import { landing } from "./landing";
import ProviderButtons from "./ProviderButtons";
import StatusNotice from "./StatusNotice";

// Signing in to a server just added: a password, a login provider, or a
// new account, made with an invite code where the server needs one. What it
// offers comes from the server's instance status, as on web's login card
// (web/src/routes/Login/), and a sign-in is saved for the server here.
// Over the options the server says which it is: its icon, its name and
// its description, when it has one.
// Reached from Invite, it carries the invite code, and joins its space
// once signed in. Reached from a screen's Sign in again with a way back,
// it lands there (landing.ts). Reached from a shared link, it carries
// the link's place as web's path, and leaves it for the server's
// screens to open (links/linkAfterSignIn.ts).

type Status =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "ready"; status: GetInstanceStatusResponse };

export default function SignIn({
  origin,
  invite,
  back,
  link,
}: {
  origin: string;
  invite?: string;
  back?: string;
  link?: string;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const styles = makeStyles(theme);
  const router = useRouter();
  const { signedIn } = useServers();
  const [status, setStatus] = useState<Status>({ state: "loading" });
  const [mode, setMode] = useState<Mode>("sign-in");
  // An admin's way to the password form where it is otherwise hidden.
  const [forcePassword, setForcePassword] = useState(false);
  // "password", or the provider whose round trip is under way.
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // False once the person has left this screen: a sign-in that answers
  // after that was abandoned, and neither saves nor takes them anywhere.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const load = useCallback(() => {
    setStatus({ state: "loading" });
    instanceClient(origin)
      .getInstanceStatus({})
      .then((status) => setStatus({ state: "ready", status }))
      .catch(() => setStatus({ state: "failed" }));
  }, [origin]);
  useEffect(load, [load]);

  const identity =
    status.state === "ready"
      ? identityOf(origin, status.status)
      : { name: hostOf(origin), iconFileId: "", description: "" };
  const { name } = identity;
  const header = (
    <Stack.Screen
      options={{
        headerTitle: () => <ServerPill origin={origin} name={name} iconFileId={identity.iconFileId} />,
      }}
    />
  );

  if (status.state !== "ready" || status.status.needsSetup) {
    const notice =
      status.state === "loading" ? "loading" : status.state === "failed" ? "unreachable" : "needs-setup";
    return (
      <View style={[styles.screen, styles.center]}>
        {header}
        <StatusNotice notice={notice} origin={origin} name={name} onRetry={load} />
      </View>
    );
  }

  const s = status.status;
  const providers = s.loginProviders;
  const passwordSignIn = s.passwordSignIn;
  // As web's passwordFormShown: admins-only or off, the form hides unless
  // asked for, and never when there is no provider to use instead.
  const showForm =
    passwordSignIn === PasswordSignIn.EVERYONE || forcePassword || providers.length === 0;
  // Where the server takes new password accounts, with an invite code
  // typed here when it needs one. Come from an invite link, the account
  // is made back there.
  const codeRequired = s.registrationPolicy === RegistrationPolicy.INVITE;
  const canCreate =
    !invite &&
    (s.registrationPolicy === RegistrationPolicy.OPEN || codeRequired) &&
    passwordSignIn === PasswordSignIn.EVERYONE;
  const creating = canCreate && mode === "create";
  // As web's forgotLinkShown: the server can email a link, and password
  // sign-in isn't off.
  const forgot = resetOffered(s.passwordResetAvailable, passwordSignIn)
    ? () => router.push({ pathname: "/forgot-password", params: { server: origin } })
    : undefined;

  const finish = async (token: string) => {
    if (!here.current) return;
    const serverId = await signedIn(origin, identity, token);
    // Kept before anything else is waited on, so the server's screens
    // can't mount for this session ahead of it.
    const shared = link ? sharedLink(origin, link) : null;
    if (shared) keepLink(serverId, shared);
    if (invite) {
      // Signed in either way: an invite that fails now (used up since it
      // was checked) is said, and the person still lands on the server.
      await joinWithInvite(origin, token, invite).catch((err) =>
        Alert.alert("Couldn't join the space", signInErrorText(err)),
      );
    }
    // Saving waits on the keychain, and they may have left meanwhile: the
    // sign-in is kept, but nobody is moved off the screen they went to.
    if (!here.current) return;
    // Opened from a link, sign-in can be the only screen in the stack,
    // with nothing under it to dismiss. The start opens the server saved
    // last, this one (src/app/index.tsx says why not /s/<id>); a way back
    // is a screen on it (landing.ts). The server's stack may not be
    // mounted yet (its gates load first), so the anchor puts the tabs
    // under that screen, for its back button and the system's back.
    if (router.canDismiss()) router.dismissAll();
    router.replace(landing(back, serverId) as Href, { withAnchor: true });
  };

  const submitPassword = async (username: string, password: string, typedCode: string) => {
    setBusy("password");
    setError(null);
    try {
      if (creating) {
        const { token, joined } = await createAccount(origin, username, password, inviteCodeOf(typedCode));
        // A server that needs the code refuses the account when the code
        // no longer works. One that stopped needing it since this screen
        // loaded makes the account anyway, kept as Invite's is.
        if (!joined && here.current) Alert.alert("Couldn't join the space", INVITE_STOPPED);
        await finish(token);
        return;
      }
      await finish(await signInWithPassword(origin, username, password));
    } catch (err) {
      setError(signInErrorText(err));
      setBusy(null);
    }
  };

  const continueWith = async (provider: string) => {
    setBusy(provider);
    setError(null);
    try {
      const result = await signInWithProvider(origin, provider);
      if (result.kind === "signedIn") {
        await finish(result.token);
        return;
      }
    } catch (err) {
      setError(signInErrorText(err));
    }
    setBusy(null);
  };

  return (
    <View style={[styles.screen, { paddingBottom: (keyboard || insets.bottom) + 8 }]}>
      {header}
      <ScrollView contentContainerStyle={styles.main} keyboardShouldPersistTaps="handled">
        <View style={styles.server}>
          <ServerTile name={name} origin={origin} iconFileId={identity.iconFileId} size={72} />
          {/* Read out as what the screen is for, which the name alone doesn't say. */}
          <Text
            style={styles.title}
            accessibilityRole="header"
            accessibilityLabel={creating ? `Join ${name}` : `Sign in to ${name}`}
          >
            {name}
          </Text>
          {identity.description !== "" && <Text style={styles.description}>{identity.description}</Text>}
        </View>
        {canCreate && showForm && (
          <ModeToggle
            mode={mode}
            onChange={(m) => {
              setMode(m);
              setError(null);
            }}
          />
        )}
        {showForm && (
          <PasswordForm
            creating={creating}
            codeRequired={codeRequired}
            pending={busy === "password"}
            locked={busy !== null}
            error={error}
            onSubmit={submitPassword}
            onForgot={forgot}
          />
        )}
        {showForm && providers.length > 0 && !creating && (
          <View style={styles.divider} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={styles.rule} />
            <Text style={styles.muted}>or</Text>
            <View style={styles.rule} />
          </View>
        )}
        {providers.length > 0 && !creating && (
          <ProviderButtons
            providers={providers}
            pending={busy !== "password" ? busy : null}
            disabled={busy !== null}
            onPress={continueWith}
          />
        )}
        {!showForm && error && (
          <Text style={styles.error} accessibilityRole="alert">
            {error}
          </Text>
        )}
        {!showForm && passwordSignIn === PasswordSignIn.ADMINS && (
          <Pressable accessibilityRole="button" onPress={() => setForcePassword(true)}>
            <Text style={styles.link}>Server admin? Sign in with a password</Text>
          </Pressable>
        )}
        {providers.length > 0 && !creating && (
          <Text style={[styles.muted, styles.centered]}>
            These are the sign-in options {name} has turned on.
          </Text>
        )}
      </ScrollView>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.surface,
    },
    center: {
      justifyContent: "center",
      paddingHorizontal: 24,
    },
    main: {
      gap: 18,
      paddingTop: 8,
      paddingHorizontal: 24,
      paddingBottom: 24,
    },
    server: {
      alignItems: "center",
      gap: 12,
      paddingBottom: 8,
    },
    title: {
      color: theme.text,
      fontSize: tokens.textDisplay,
      lineHeight: tokens.textDisplay * tokens.leadingTight,
      fontWeight: "700",
      textAlign: "center",
    },
    description: {
      maxWidth: 300,
      color: theme.textMuted,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingBody,
      textAlign: "center",
    },
    error: {
      color: theme.danger,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    divider: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    rule: {
      flex: 1,
      height: StyleSheet.hairlineWidth,
      backgroundColor: theme.border,
    },
    muted: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    centered: {
      textAlign: "center",
    },
    link: {
      color: theme.accent,
      fontSize: tokens.textUi,
      fontWeight: "600",
      textAlign: "center",
    },
  });
}
