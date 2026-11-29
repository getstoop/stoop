import { StyleSheet, View } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";
import { BAR_WIDTH } from "./bars";

// A voice clip's bars, across the width its holder gives it: each as tall as
// its level (0..1, core/clipPlayer normaliseBars) of `height`, about
// the middle, the first `played` in the accent. Drawn only: whoever
// holds it says where the clip is to a screen reader, and takes the
// touches.
export default function ClipBars({
  bars,
  played,
  height,
}: {
  bars: readonly number[];
  played: number;
  height: number;
}) {
  const styles = makeStyles(useTheme());
  return (
    <View
      style={[styles.bars, { height }]}
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      {bars.map((level, index) => (
        <View
          // biome-ignore lint/suspicious/noArrayIndexKey: a bar is its place in the clip
          key={index}
          style={[styles.bar, { height: level * height }, index < played && styles.played]}
        />
      ))}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    bars: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      overflow: "hidden",
    },
    bar: {
      width: BAR_WIDTH,
      borderRadius: tokens.radiusPill,
      backgroundColor: theme.textMuted,
    },
    played: {
      backgroundColor: theme.accent,
    },
  });
}
