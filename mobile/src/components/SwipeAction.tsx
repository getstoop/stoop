import * as Haptics from "expo-haptics";
import { type ReactNode, useRef, useState } from "react";
import { type LayoutChangeEvent, Pressable, StyleSheet, Text } from "react-native";
import Swipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, { type SharedValue, SlideOutLeft, useAnimatedReaction, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { type Theme, tokens, useTheme } from "../theme";

// A row that swipes left to show one action, a shortcut for something
// the row offers elsewhere too (onAction): a Messages row's Close, an
// Activity card's Read. A swipe past most of the row's width does it on
// letting go, where the finger is when it lets go deciding, with a buzz
// when it gets that far; short of that it rests open on the action.
// Behind the row is the action's colour, so a long swipe reads as the
// action growing. One row rests open at a time (onSwipe: the screen
// closes the last as another starts). The action is drawn under every
// row, so a screen reader is kept from it until the row is open; the row
// has it among its own actions instead. A row asked to (slidesOut)
// slides on off to the left as it leaves the list, and the list closes
// up behind it (the list's itemLayoutAnimation).

const ACTION_WIDTH = 88;
// How far across the row, as a share of its width, a swipe does the action.
const FULL_SWIPE = 0.6;

export default function SwipeAction({
  children,
  label,
  accessibilityLabel,
  icon,
  onAction,
  onSwipe,
  slidesOut = false,
}: {
  children: ReactNode;
  // The action's word under its icon, and its name to a screen reader.
  label: string;
  accessibilityLabel: string;
  icon: (color: string) => ReactNode;
  onAction: () => void;
  onSwipe: (row: SwipeableMethods) => void;
  // Whether the row slides off to the left as it leaves the list (a
  // Messages row closed); otherwise it goes at once.
  slidesOut?: boolean;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const row = useRef<SwipeableMethods>(null);
  const width = useSharedValue(0);
  // The row's offset, as the swipeable hands it to its actions.
  const offset = useRef<SharedValue<number> | null>(null);
  const [open, setOpen] = useState(false);
  const buzz = () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  const swiping = () => {
    if (row.current) onSwipe(row.current);
  };

  return (
    <Animated.View
      exiting={slidesOut ? SlideOutLeft.duration(tokens.dur) : undefined}
      onLayout={(event: LayoutChangeEvent) => {
        width.value = event.nativeEvent.layout.width;
      }}
    >
      <Swipeable
        ref={row}
        friction={1}
        rightThreshold={ACTION_WIDTH / 2}
        containerStyle={styles.behind}
        childrenContainerStyle={styles.front}
        renderRightActions={(_progress, translation) => {
          offset.current = translation;
          return (
            <Action
              translation={translation}
              width={width}
              hidden={!open}
              label={label}
              accessibilityLabel={accessibilityLabel}
              icon={icon}
              onFull={buzz}
              onPress={onAction}
              styles={styles}
            />
          );
        }}
        onSwipeableOpenStartDrag={swiping}
        onSwipeableWillOpen={() => {
          swiping();
          // Read as it is let go, before the row springs back to the action.
          if (-(offset.current?.value ?? 0) > width.value * FULL_SWIPE) onAction();
        }}
        onSwipeableOpen={() => setOpen(true)}
        onSwipeableWillClose={() => setOpen(false)}
      >
        {children}
      </Swipeable>
    </Animated.View>
  );
}

function Action({
  translation,
  width,
  hidden,
  label,
  accessibilityLabel,
  icon,
  onFull,
  onPress,
  styles,
}: {
  translation: SharedValue<number>;
  width: SharedValue<number>;
  hidden: boolean;
  label: string;
  accessibilityLabel: string;
  icon: (color: string) => ReactNode;
  onFull: () => void;
  onPress: () => void;
  styles: ReturnType<typeof makeStyles>;
}) {
  const theme = useTheme();
  useAnimatedReaction(
    () => width.value > 0 && -translation.value > width.value * FULL_SWIPE,
    (past, before) => {
      if (past && before === false) scheduleOnRN(onFull);
    },
  );
  return (
    <Pressable
      // Hidden, it has no name either: Android's view tree keeps a view
      // a screen reader is kept from, and Maestro reads that tree.
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
      accessibilityRole="button"
      accessibilityLabel={hidden ? undefined : accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => [styles.action, pressed && styles.pressed]}
    >
      {icon(theme.text)}
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    behind: {
      borderRadius: tokens.radiusMd,
      backgroundColor: theme.raised,
    },
    front: {
      backgroundColor: theme.surface,
    },
    action: {
      width: ACTION_WIDTH,
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
    },
    pressed: {
      opacity: 0.7,
    },
    label: {
      color: theme.text,
      fontSize: tokens.textSm,
    },
  });
}
