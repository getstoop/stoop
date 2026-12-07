import { StyleSheet, Text } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";
import TitlePill, { TITLE_LINE, TITLE_SCALE } from "../Channel/TitlePill";

// The Blocked people screen's title, in the floating header's pill:
// "Blocked people", and under it the server the list is for.
export default function BlockedPeopleTitle({ serverName }: { serverName: string }) {
  const styles = makeStyles(useTheme());
  return (
    <TitlePill label={`Blocked people, ${serverName}`}>
      <Text style={styles.name} maxFontSizeMultiplier={TITLE_SCALE} numberOfLines={1}>
        Blocked people
      </Text>
      <Text style={styles.about} maxFontSizeMultiplier={TITLE_SCALE} numberOfLines={1}>
        {serverName}
      </Text>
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
