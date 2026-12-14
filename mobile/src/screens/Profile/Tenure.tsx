import { type Timestamp, timestampDate } from "@bufbuild/protobuf/wkt";
import { sinceLine } from "@stoop/core/botAccess";
import { tenureLabel } from "@stoop/core/tenure";
import { StyleSheet, Text, View } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";
import ProfileSection from "./ProfileSection";
import { longDate } from "./profileRules";

// How long they have been on the server. Nothing without a date: a
// deleted account, or a server from before it gave one.
export default function Tenure({
  createdAt,
  bot,
  by,
}: {
  createdAt: Timestamp | undefined;
  bot: boolean;
  // Who added a bot, for those who may know.
  by?: string;
}) {
  const styles = makeStyles(useTheme());
  if (!createdAt) return null;
  const created = timestampDate(createdAt);
  return (
    <ProfileSection heading="On this server">
      <View style={styles.lines}>
        <Text style={styles.tenure}>{tenureLabel(created)}</Text>
        <Text style={styles.since}>
          {sinceLine(bot, longDate(created), by)}
        </Text>
      </View>
    </ProfileSection>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    lines: {
      gap: 2,
    },
    tenure: {
      color: theme.text,
      fontSize: tokens.textXl,
      lineHeight: tokens.textXl * tokens.leadingTight,
      fontWeight: "600",
    },
    since: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
  });
}
