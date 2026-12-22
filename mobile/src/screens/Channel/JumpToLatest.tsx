import { isLiquidGlassAvailable } from "expo-glass-effect";
import { useEffect, useRef } from "react";
import { Animated, Platform, Pressable, StyleSheet, Text } from "react-native";
import { ArrowDownIcon } from "../../components/Icons";
import { tokens, useTheme } from "../../theme";
import Surface from "./Surface";

// A round button over the composer's right end that takes the reader
// back to the newest message: the composer's surface (Liquid Glass where
// iOS has it, else the panel) with an arrow pointing down. It fades in
// while the reader is away from the newest message and out once they
// are back; from then it takes no taps and a screen reader passes it
// over. With messages arrived out of view it widens to say how many
// ("3 new"), outlined and written in the accent, and still shows that as
// it fades out.
export default function JumpToLatest({
  shown,
  count,
  onPress,
}: {
  shown: boolean;
  count: number;
  onPress: () => void;
}) {
  const theme = useTheme();
  const glass = Platform.OS === "ios" && isLiquidGlassAvailable();
  const opacity = useRef(new Animated.Value(shown ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(opacity, { toValue: shown ? 1 : 0, duration: tokens.dur, useNativeDriver: true }).start();
  }, [shown, opacity]);
  const said = useRef(count);
  if (shown) said.current = count;
  const label = said.current > 0 ? `${said.current} new` : "";
  const color = label ? theme.accent : theme.text;
  return (
    <Animated.View
      style={{ opacity }}
      pointerEvents={shown ? "auto" : "none"}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? "auto" : "no-hide-descendants"}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label ? `Jump to the latest message, ${label}` : "Jump to the latest message"}
        onPress={onPress}
        style={({ pressed }) => pressed && styles.down}
      >
        <Surface
          glass={glass}
          outline={label ? theme.accent : undefined}
          style={label ? { ...styles.round, ...styles.wide } : styles.round}
        >
          {label ? <Text style={[styles.count, { color }]}>{label}</Text> : null}
          <ArrowDownIcon color={color} size={22} />
        </Surface>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  round: {
    width: 44,
    height: 44,
    borderRadius: tokens.radiusPill,
    alignItems: "center",
    justifyContent: "center",
  },
  // With the count: a pill as tall, as wide as what it says.
  wide: {
    width: "auto",
    flexDirection: "row",
    gap: 6,
    paddingLeft: 16,
    paddingRight: 12,
  },
  count: {
    fontSize: 15,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  down: {
    opacity: 0.85,
  },
});
