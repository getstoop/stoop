import type { InstanceAdmin } from "@stoop/gen/stoop/instance/v1/user_pb";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import type { AdminsView } from "../../api/admins";
import { type Theme, tokens, useTheme } from "../../theme";
import AdminRow from "./AdminRow";
import AdminsNotice from "./AdminsNotice";

// What Server info's Server admins group holds: a row for each of the
// people who run the server, in the server's order, or why they can't
// be shown: the sign-in to that server ended, or the server didn't
// answer.
export default function AdminsCard({
  view,
  name,
  origin,
  busy,
  onMessage,
  onSignIn,
  onRetry,
}: {
  view: { state: "loading" } | AdminsView;
  // The server's, for the sentence about signing in.
  name: string;
  origin: string;
  busy: boolean;
  onMessage: (admin: InstanceAdmin) => void;
  onSignIn: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);

  if (view.state === "loading") {
    return (
      <View style={[styles.row, styles.loading]} accessible accessibilityLabel="Loading the server admins">
        <ActivityIndicator color={theme.textMuted} />
      </View>
    );
  }

  if (view.state === "ended") {
    return <AdminsNotice message={`Sign in to ${name} to see its admins.`} action="Sign in again" onPress={onSignIn} />;
  }

  if (view.state === "failed") {
    return <AdminsNotice message="Couldn't load the server admins." action="Try again" onPress={onRetry} />;
  }

  if (view.admins.length === 0) {
    return (
      <View style={styles.row}>
        <Text style={styles.none}>No admins to show.</Text>
      </View>
    );
  }

  return (
    <View testID="server-admins">
      {view.admins.map((admin, index) => (
        <AdminRow
          key={admin.userId}
          admin={admin}
          self={admin.userId === view.readerId}
          divided={index > 0}
          busy={busy}
          origin={origin}
          token={view.token}
          onMessage={onMessage}
        />
      ))}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: 52,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    loading: {
      justifyContent: "center",
    },
    none: {
      flex: 1,
      color: theme.textMuted,
      fontSize: tokens.textBody,
    },
  });
}
