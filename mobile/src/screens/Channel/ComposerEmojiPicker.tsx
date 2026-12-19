import { useCallback, useEffect, useRef, useState } from "react";
import { Modal, Platform, Pressable, StyleSheet } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { type Theme, useTheme } from "../../theme";
import EmojiPicker, { type EmojiPickerHandle } from "./EmojiPicker";

// The composer's emoji picker: the reactions' picker (EmojiPicker) as a
// sheet of its own over a scrim, as the message menu shows it but with
// no card above, named for what a pick does, as on web ("Insert emoji").
// Nothing in it is filled, a pick being no toggle. The pick, or none
// (a tap on the scrim, a swipe down, Android's back), is handed over
// (onClose) once the sheet has gone: on iOS once the modal itself is
// dismissed, so the field can take the keyboard back, or after a moment
// should that never be said, as the attach sheet hands over.
const DISMISS_FALLBACK_MS = 1000;

export default function ComposerEmojiPicker({
  recent,
  origin,
  token,
  onClose,
}: {
  // What this phone used recently on this server, read before it opens.
  recent: string[];
  origin: string;
  token: string;
  onClose: (emoji: string | null) => void;
}) {
  const styles = makeStyles(useTheme());
  const shown = useSharedValue(0);
  const fade = useAnimatedStyle(() => ({ opacity: shown.value }));
  const picker = useRef<EmojiPickerHandle>(null);
  const picked = useRef<string | null>(null);
  const [visible, setVisible] = useState(true);
  // Handed over once, whichever of the two says it has gone, to the
  // composer as it stands then (the sheet keeps the callback it started
  // closing with).
  const handed = useRef(false);
  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  const gone = useCallback(() => {
    if (handed.current) return;
    handed.current = true;
    latestClose.current(picked.current);
  }, []);
  const fallback = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closed = useCallback(() => {
    if (Platform.OS !== "ios") {
      gone();
      return;
    }
    setVisible(false);
    fallback.current = setTimeout(gone, DISMISS_FALLBACK_MS);
  }, [gone]);
  useEffect(
    () => () => {
      if (fallback.current) clearTimeout(fallback.current);
    },
    [],
  );
  const close = () => picker.current?.dismiss();

  return (
    <Modal
      transparent
      visible={visible}
      animationType="none"
      onRequestClose={close}
      onDismiss={gone}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <GestureHandlerRootView style={styles.fill} onAccessibilityEscape={close}>
        <Animated.View style={[styles.scrim, fade]} pointerEvents="none" />
        <Pressable
          style={styles.fill}
          accessibilityRole="button"
          accessibilityLabel="Close"
          onPress={close}
          testID="composer-emoji-close"
        />
        <EmojiPicker
          ref={picker}
          shown={shown}
          label="Insert emoji"
          recent={recent}
          origin={origin}
          token={token}
          reacted={none}
          onPick={(emoji) => {
            picked.current = emoji;
          }}
          onClose={closed}
        />
      </GestureHandlerRootView>
    </Modal>
  );
}

const none = () => false;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    fill: {
      flex: 1,
    },
    scrim: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      backgroundColor: theme.scrim,
    },
  });
}
