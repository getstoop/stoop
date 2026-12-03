import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { BackHandler, type LayoutChangeEvent, Modal, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Picture } from "../../call/video";
import { CloseIcon, MicIcon, MicOffIcon } from "../../components/Icons";
import { tokens } from "../../theme";
import { ON_VIDEO } from "./onVideo";
import ShareZoom from "./ShareZoom";
import { shareLabel } from "./shareRules";
import { useTurnsWithPhone } from "./useTurnsWithPhone";

// The round buttons over the share.
const BUTTON = 44;

// A share full screen: the whole of it on black, which a pinch zooms
// (ShareZoom), under two round buttons at the top, Close on the left
// and the call's Mute on the right, with whose screen it is on the
// plate in the lower left corner. A modal over the room's screen, as
// the picture viewer is (components/Viewer), not a route: the call and
// its sound carry on under it, and the room's screen takes it away when
// the share ends or the call does. Close, Android's back and a screen
// reader's escape close it. The status bar hides while it is open.
//
// It turns with the phone, the one screen that does (useTurnsWithPhone):
// the share is fitted to the box it then has, and the buttons and the
// plate keep inside the safe area on every side, clear of the camera's
// cutout and the home indicator when the phone is sideways.
export default function ShareScreen({
  share,
  name,
  muted,
  onToggleMute,
  onClose,
}: {
  share: Picture;
  // Its owner's name.
  name: string;
  // This account's microphone.
  muted: boolean;
  onToggleMute: () => void;
  onClose: () => void;
}) {
  const letTurn = useTurnsWithPhone();
  const insets = useSafeAreaInsets();
  // The share's box is as big as the modal turns out to be, which on
  // Android need not be the window's size.
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  // Android's modal copies the activity's system bars as it is shown, so
  // the status bar is hidden a moment before it (as the viewer does).
  const [ready, setReady] = useState(Platform.OS !== "android");
  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => setReady(true), BARS_SETTLE_MS);
    // Back before the modal is up, which takes its own once shown.
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => {
      clearTimeout(timer);
      sub.remove();
    };
  }, [ready, onClose]);

  const measured = ({ nativeEvent }: LayoutChangeEvent) => {
    const { width, height } = nativeEvent.layout;
    if (width !== size?.width || height !== size?.height) setSize({ width, height });
  };
  const label = shareLabel(name);

  return (
    <>
      <StatusBar hidden />
      {ready && (
        <Modal
          transparent
          visible
          animationType="fade"
          onRequestClose={onClose}
          onShow={letTurn}
          statusBarTranslucent
          navigationBarTranslucent
          // iOS asks the modal itself which ways it may be shown.
          supportedOrientations={SIDES}
        >
          <GestureHandlerRootView
            style={styles.root}
            onLayout={measured}
            accessibilityViewIsModal
            onAccessibilityEscape={onClose}
          >
            {size && (
              <ShareZoom
                // A share that changes shape, or a box that changes size,
                // starts again unzoomed: where it was moved to belongs to
                // the shape it had.
                key={`${size.width}x${size.height}:${share.aspect ?? ""}`}
                share={share}
                width={size.width}
                height={size.height}
                label={label}
              />
            )}
            <View
              style={[styles.top, { top: insets.top + 8, left: insets.left + EDGE, right: insets.right + EDGE }]}
              pointerEvents="box-none"
            >
              <Pressable
                style={styles.button}
                onPress={onClose}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="Close"
              >
                <CloseIcon color={ON_VIDEO.text} size={20} />
              </Pressable>
              <Pressable
                style={styles.button}
                onPress={onToggleMute}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={muted ? "Unmute" : "Mute"}
              >
                {muted ? (
                  <MicOffIcon color={ON_VIDEO.danger} size={22} />
                ) : (
                  <MicIcon color={ON_VIDEO.text} size={22} />
                )}
              </Pressable>
            </View>
            <View
              style={[styles.foot, { bottom: insets.bottom + 12, left: insets.left + EDGE, right: insets.right + EDGE }]}
              pointerEvents="none"
            >
              <View style={styles.plate}>
                <Text style={styles.words} maxFontSizeMultiplier={1.5} numberOfLines={1}>
                  {label}
                </Text>
              </View>
            </View>
          </GestureHandlerRootView>
        </Modal>
      )}
    </>
  );
}

const BARS_SETTLE_MS = 100;

// The ways the phone is held that the modal is shown in, on iOS.
const SIDES = ["portrait", "landscape"] as const;

// The buttons and the plate, from the safe area's left and right.
const EDGE = 16;

const styles = StyleSheet.create({
  root: {
    flex: 1,
    // A share is looked at on black, whatever the theme.
    backgroundColor: "#000000",
  },
  top: {
    position: "absolute",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  button: {
    width: BUTTON,
    height: BUTTON,
    borderRadius: BUTTON / 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: ON_VIDEO.fill,
  },
  foot: {
    position: "absolute",
    flexDirection: "row",
  },
  plate: {
    flexShrink: 1,
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: tokens.radius,
    backgroundColor: ON_VIDEO.fill,
  },
  words: {
    color: ON_VIDEO.text,
    fontSize: tokens.textUi,
    fontWeight: "600",
  },
});
