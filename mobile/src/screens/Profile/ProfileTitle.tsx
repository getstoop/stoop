import { StyleSheet, Text } from "react-native";
import { useTheme } from "../../theme";
import TitlePill, { TITLE_LINE, TITLE_SCALE } from "../Channel/TitlePill";

// The screen's title, in the channel's pill.
export default function ProfileTitle() {
  const theme = useTheme();
  return (
    <TitlePill label="Profile">
      <Text style={[styles.name, { color: theme.text }]} maxFontSizeMultiplier={TITLE_SCALE} numberOfLines={1}>
        Profile
      </Text>
    </TitlePill>
  );
}

const styles = StyleSheet.create({
  name: {
    ...TITLE_LINE,
    fontSize: 17,
    fontWeight: "700",
  },
});
