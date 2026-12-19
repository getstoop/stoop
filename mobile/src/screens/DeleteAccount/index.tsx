import { Stack, useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { BackHandler, ScrollView, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { SavedServer } from "../../servers";
import { type Theme, useTheme } from "../../theme";
import DeleteAccountForm from "./DeleteAccountForm";

// Deleting your account on the current server, pushed from the You tab:
// the form (DeleteAccountForm) under the stack's own header. While the
// delete is out the screen can't be left: no back button, no swipe, and
// Android's back does nothing, so the answer lands here. Sign in again
// comes back here.
export default function DeleteAccount({ server }: { server: SavedServer }) {
  const styles = makeStyles(useTheme());
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const latestBusy = useRef(busy);
  latestBusy.current = busy;
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => latestBusy.current);
      return () => sub.remove();
    }, []),
  );

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 16 }]}
      testID="delete-account-screen"
    >
      <Stack.Screen options={{ gestureEnabled: !busy, headerBackVisible: !busy }} />
      <DeleteAccountForm server={server} onBusy={setBusy} back={`/s/${server.id}/delete-account`} />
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
      paddingHorizontal: 16,
    },
  });
}
