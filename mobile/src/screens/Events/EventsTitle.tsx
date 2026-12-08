import { StyleSheet, Text } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";
import TitlePill, { TITLE_LINE, TITLE_SCALE } from "../Channel/TitlePill";

// The Events screen's title, in the floating header's pill: "Events", and
// under it the space's name once it is known.
export default function EventsTitle({ spaceName }: { spaceName?: string }) {
  const styles = makeStyles(useTheme());
  return (
    <TitlePill label={spaceName ? `Events, ${spaceName}` : "Events"}>
      <Text style={styles.name} maxFontSizeMultiplier={TITLE_SCALE} numberOfLines={1}>
        Events
      </Text>
      {!!spaceName && (
        <Text style={styles.about} maxFontSizeMultiplier={TITLE_SCALE} numberOfLines={1}>
          {spaceName}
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
