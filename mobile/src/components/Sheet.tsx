import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Modal, Platform, Pressable, StyleSheet, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { type SharedValue, useSharedValue } from "react-native-reanimated";
import { initialWindowMetrics, SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { useSheet } from "../hooks/useSheet";
import { type Theme, tokens, useTheme } from "../theme";
import SheetFrame from "./SheetFrame";

// A sheet over the screen, in its own modal: a scrim, an optional card
// above the sheet, and the sheet itself, with its handle, drawn up from
// the bottom over the safe area. A tap on the scrim, a swipe down or
// Android's back closes it (useSheet), and onClose runs once it has
// slid out. What it holds is the caller's: a menu's items (MenuSheet),
// or something to read. The modal covers the whole window, the tab bar
// included, so it measures its own safe area: the one around the
// screen that opened it can count the tab bar in. Another sheet can
// take this one's place under the same scrim and card (`instead`), as
// the report sheet takes a menu's: it is drawn on the modal's `shown`
// and closes itself, and the scrim, Android's back and the screen
// reader's escape close it rather than the sheet it replaced. With
// `afterDismissed`, onClose waits on iOS until the modal itself is
// dismissed (or a moment, should that never be said), for a caller that
// presents a system screen once the sheet has gone: one presented while
// the modal is still going is dismissed with it (AttachSheet does the
// same). While `locked` only the caller's own dismiss closes it: the
// scrim, a swipe, Android's back and the screen reader's escape do
// nothing.

// How long iOS gets to say the modal has gone before it is taken as gone.
const DISMISS_FALLBACK_MS = 1000;

export type SheetControls = {
  // Slides the sheet out, then onClose.
  dismiss: () => void;
  // Whether it is already on its way out, and should take no more presses.
  closing: () => boolean;
  // Keeps swipes that start this many points or more below the sheet's
  // top edge for what the sheet holds (a list scrolled away from its
  // top, given where the list starts); null gives them back to the
  // sheet. The handle and the room above stay the sheet's throughout.
  hold: (from: number | null) => void;
};

export default function Sheet({
  label,
  menu = false,
  closeTestID,
  card,
  instead,
  afterDismissed = false,
  locked = false,
  onClose,
  children,
}: {
  // What a screen reader calls the sheet.
  label: string;
  // Whether it is a menu of items, for a screen reader.
  menu?: boolean;
  // The scrim's, for the flows.
  closeTestID: string;
  card?: ReactNode;
  instead?: { render: (shown: SharedValue<number>) => ReactNode; dismiss: () => void };
  afterDismissed?: boolean;
  locked?: boolean;
  onClose: () => void;
  children: ReactNode | ((sheet: SheetControls) => ReactNode);
}) {
  const styles = makeStyles(useTheme());
  const shown = useSharedValue(0);
  const waits = afterDismissed && Platform.OS === "ios";
  const [visible, setVisible] = useState(true);
  // Said once, whichever of the dismissal and the fallback comes first.
  const said = useRef(false);
  const gone = useCallback(() => {
    if (said.current) return;
    said.current = true;
    onClose();
  }, [onClose]);
  const fallback = useRef<ReturnType<typeof setTimeout> | null>(null);
  const slidOut = useCallback(() => {
    if (!waits) {
      onClose();
      return;
    }
    setVisible(false);
    fallback.current = setTimeout(gone, DISMISS_FALLBACK_MS);
  }, [waits, onClose, gone]);
  useEffect(
    () => () => {
      if (fallback.current) clearTimeout(fallback.current);
    },
    [],
  );
  const sheet = useSheet(shown, slidOut, locked);
  const { dismiss, closing, hold, fade } = sheet;
  const close = () => {
    if (instead) instead.dismiss();
    else if (!locked) dismiss();
  };

  return (
    <Modal
      transparent
      visible={visible}
      animationType="none"
      onRequestClose={close}
      onDismiss={waits ? gone : undefined}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <GestureHandlerRootView style={styles.fill} onAccessibilityEscape={close}>
          <Animated.View style={[styles.scrim, fade]} pointerEvents="none" />
          <View style={styles.above}>
            <Pressable
              style={StyleSheet.absoluteFill}
              accessibilityRole="button"
              accessibilityLabel="Close"
              disabled={locked}
              onPress={close}
              testID={closeTestID}
            />
            {card && (
              <Animated.View style={[styles.card, fade]} pointerEvents="none">
                {card}
              </Animated.View>
            )}
          </View>
          {instead ? (
            instead.render(shown)
          ) : (
            <SheetFrame
              sheet={{ ...sheet, dismiss: close }}
              style={styles.sheet}
              accessibilityRole={menu ? "menu" : undefined}
              accessibilityLabel={label}
            >
              <View style={styles.handle} />
              {typeof children === "function" ? children({ dismiss, closing, hold }) : children}
              <SheetFoot />
            </SheetFrame>
          )}
        </GestureHandlerRootView>
      </SafeAreaProvider>
    </Modal>
  );
}

// The room under what the sheet holds: what the window keeps clear at
// its bottom (the home indicator, Android's navigation bar), and a
// little more.
function SheetFoot() {
  const insets = useSafeAreaInsets();
  return <View style={{ height: Math.max(insets.bottom, 8) + 8 }} />;
}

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
    above: {
      flex: 1,
      justifyContent: "flex-end",
      paddingHorizontal: 16,
      paddingBottom: 12,
    },
    card: {
      borderRadius: tokens.radiusLg,
      backgroundColor: theme.surface,
    },
    sheet: {
      paddingTop: 8,
      paddingHorizontal: 8,
      borderTopLeftRadius: tokens.radiusLg,
      borderTopRightRadius: tokens.radiusLg,
      backgroundColor: theme.panel,
    },
    handle: {
      alignSelf: "center",
      width: 36,
      height: 5,
      marginBottom: 12,
      borderRadius: tokens.radiusPill,
      backgroundColor: theme.border,
    },
  });
}
