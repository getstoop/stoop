import { StyleSheet, Text, View } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";

// Over a bot's profile when it is not running: the words come from
// botView (core/botAccess). A bot stopped with its creator is in the
// warning colour, as on web; one deactivated for good is plain.
export default function BotNotice({ words, warn }: { words: string; warn: boolean }) {
  const styles = makeStyles(useTheme());
  return (
    <View style={[styles.notice, warn && styles.warn]} accessibilityRole="alert" testID="bot-notice">
      <Text style={styles.words}>{words}</Text>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    notice: {
      padding: 12,
      borderRadius: tokens.radiusMd,
      backgroundColor: theme.panel,
    },
    warn: {
      backgroundColor: theme.warnSoft,
    },
    words: {
      color: theme.text,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
  });
}
