import { type ComponentRef, type ReactNode, useEffect, useRef } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, View } from "react-native";
import Animated, { interpolate, useAnimatedStyle } from "react-native-reanimated";
import { ChevronDownIcon } from "../../components/Icons";
import { useTheme } from "../../theme";
import type { TitleMenuButtonState } from "./TitleMenu";
import { SIDE, titleMenuHint } from "./titleMenuRules";

// A title in a menu's pill (TitleMenu): what TitlePill draws inside its
// surface, as the button that opens the menu and closes it, with a
// small chevron at its right end that fades as the card opens. The
// surface around it is the menu's card. A screen reader is brought back
// to it when the reader closes the menu.
export default function TitleMenuButton({
  label,
  lead,
  menu,
  children,
}: {
  label: string;
  lead?: number;
  menu: TitleMenuButtonState;
  children: ReactNode;
}) {
  const theme = useTheme();
  const { progress } = menu;
  const button = useRef<ComponentRef<typeof View>>(null);
  const { closes } = menu;
  const seen = useRef(closes);
  useEffect(() => {
    if (seen.current === closes) return;
    seen.current = closes;
    if (button.current) AccessibilityInfo.sendAccessibilityEvent(button.current, "focus");
  }, [closes]);
  const chevron = useAnimatedStyle(() => ({ opacity: interpolate(progress.value, [0, 0.4], [1, 0], "clamp") }));
  return (
    <Pressable
      ref={button}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={titleMenuHint(menu.name, menu.open)}
      accessibilityState={{ expanded: menu.open }}
      onPress={menu.toggle}
      style={({ pressed }) => [
        styles.button,
        { minHeight: menu.minHeight },
        lead !== undefined && { paddingLeft: lead },
        pressed && styles.down,
      ]}
    >
      <View style={styles.title}>{children}</View>
      <Animated.View style={chevron}>
        <ChevronDownIcon color={theme.textMuted} size={16} />
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // The pill's own padding (TitlePill), less at the right, where the
  // chevron ends it.
  button: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: SIDE,
    paddingRight: 12,
    paddingVertical: 4,
  },
  title: {
    flex: 1,
    alignItems: "flex-start",
    gap: 1,
  },
  down: {
    opacity: 0.6,
  },
});
