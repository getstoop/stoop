import { reasonLabel } from "@stoop/core/reports";
import type { MessageAuthor } from "@stoop/gen/stoop/chat/v1/message_pb";
import type { ReportReason } from "@stoop/gen/stoop/chat/v1/report_pb";
import { StyleSheet, Text, View } from "react-native";
import Badge from "../../components/Badge";
import { type Theme, tokens, useTheme } from "../../theme";

// A filing of a message's case or a person's (UserReports), which carry
// the same fields.
export type Filing = { reporter?: MessageAuthor; reason: ReportReason; note: string };

// Who reported a message or a person and why, oldest first, as web's
// ReportFilings: each reporter's name, their reason as a badge and their
// note. A case whose reporters all deleted their accounts has no filings
// left and says so.
export default function ReportFilings({ filings }: { filings: readonly Filing[] }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  if (filings.length === 0) {
    return <Text style={styles.none}>Whoever reported this has since deleted their account.</Text>;
  }
  return (
    <View style={styles.list}>
      {filings.map((filing, index) => {
        const name = filing.reporter?.displayName || filing.reporter?.username || "Someone";
        const reason = reasonLabel(filing.reason);
        return (
          <View
            // biome-ignore lint/suspicious/noArrayIndexKey: a reporter whose account went has no id
            key={filing.reporter?.id || index}
            style={styles.filing}
            accessible
            accessibilityLabel={[`Reported by ${name}`, reason, filing.note].filter(Boolean).join(", ")}
          >
            <Text style={styles.name}>
              {name}
              {filing.reporter?.deleted && <Text style={styles.muted}> (deleted)</Text>}
            </Text>
            {!!reason && <Badge words={reason} />}
            {!!filing.note && <Text style={styles.note}>{filing.note}</Text>}
          </View>
        );
      })}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    list: {
      gap: 6,
    },
    filing: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      columnGap: 8,
      rowGap: 4,
    },
    name: {
      color: theme.text,
      fontSize: tokens.textUi,
      fontWeight: "600",
    },
    muted: {
      color: theme.textMuted,
      fontWeight: "400",
    },
    note: {
      flexShrink: 1,
      color: theme.textMuted,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    none: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
  });
}
