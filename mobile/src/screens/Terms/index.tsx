import { ScrollView, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import TermsText from "../../components/TermsText";
import { type Theme, useTheme } from "../../theme";

// The terms of use this app bundles, for reading again: the text the
// terms gate asks about (screens/TermsGate), with nothing to answer.
export default function Terms() {
  const insets = useSafeAreaInsets();
  const styles = makeStyles(useTheme());
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
      testID="terms-read"
    >
      <TermsText title />
    </ScrollView>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.surface,
    },
    content: {
      paddingTop: 8,
      paddingHorizontal: 24,
    },
  });
}
