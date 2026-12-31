import { StyleSheet, Text, View } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";

// Shown while push registration is failing (push/failing.ts), in the
// refused notice's card.
export default function NotReachingNotice() {
  const styles = makeStyles(useTheme());
  return (
    <View style={styles.card} testID="notifications-not-reaching">
      <Text style={styles.text}>Notifications aren't reaching this phone right now. Stoop will keep trying.</Text>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    card: {
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderRadius: tokens.radiusLg,
      borderWidth: 1,
      borderColor: theme.warn,
      backgroundColor: theme.panel,
    },
    text: {
      color: theme.text,
      fontSize: tokens.textUi,
    },
  });
}
