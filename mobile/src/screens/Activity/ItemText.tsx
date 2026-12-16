import type { ActivityItem } from "@stoop/gen/stoop/chat/v1/activity_pb";
import type { ReactNode } from "react";
import { StyleSheet, Text } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";
import { itemWords } from "./cards";

// An item's words on one line: its tag when it named everyone, then the
// preview with the reader's handle lit (cards.ts itemWords). `lead` goes
// first: a thread card's "who: ".
export default function ItemText({ item, handle, lead }: { item: ActivityItem; handle: string; lead?: ReactNode }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const { tag, parts } = itemWords(item, handle);
  return (
    <Text style={styles.line} numberOfLines={1}>
      {lead}
      {tag !== "" && <Text style={styles.tag}>{` ${tag} `}</Text>}
      {tag !== "" && " "}
      {parts.map((part, i) =>
        part.mention ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts never reorder
          <Text key={i} style={styles.mention}>
            {part.text}
          </Text>
        ) : (
          part.text
        ),
      )}
    </Text>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    line: {
      flexShrink: 1,
      color: theme.text,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingUi,
    },
    tag: {
      color: theme.text,
      fontSize: tokens.textSm,
      fontWeight: "600",
      backgroundColor: theme.raised,
    },
    mention: {
      fontWeight: "600",
      backgroundColor: theme.accentSoft,
    },
  });
}
