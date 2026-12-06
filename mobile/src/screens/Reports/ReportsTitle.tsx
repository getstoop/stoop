import { StyleSheet, Text } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";
import TitlePill, { TITLE_LINE, TITLE_SCALE } from "../Channel/TitlePill";

// The Reports screen's title, in the floating header's pill: "Reports",
// and under it the space and how many cases are open once they are
// known (reportRules reportsSubtitle).
export default function ReportsTitle({ subtitle }: { subtitle?: string }) {
  const styles = makeStyles(useTheme());
  return (
    <TitlePill label={subtitle ? `Reports, ${subtitle}` : "Reports"}>
      <Text style={styles.name} maxFontSizeMultiplier={TITLE_SCALE} numberOfLines={1}>
        Reports
      </Text>
      {!!subtitle && (
        <Text style={styles.about} maxFontSizeMultiplier={TITLE_SCALE} numberOfLines={1}>
          {subtitle}
        </Text>
      )}
    </TitlePill>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    name: {
      ...TITLE_LINE,
      color: theme.text,
      fontSize: 17,
      fontWeight: "700",
    },
    about: {
      ...TITLE_LINE,
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
  });
}
