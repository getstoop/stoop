import type { ActivityCard } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { memo } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";
import { goToLabel } from "./cards";
import { useTap } from "./useTap";

// The link under an open stack, to the stack's place (onPress): small,
// the accent's, at the lines' inset, and the cards' gap under it. A
// swipe across it is not a press (useTap).
export default memo(function GoToLink({
  card,
  onPress,
}: {
  card: ActivityCard;
  onPress: (card: ActivityCard) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const tap = useTap(() => onPress(card));
  return (
    <Pressable
      accessibilityRole="link"
      onPressIn={tap.onPressIn}
      onPress={tap.onPress}
      style={({ pressed }) => [styles.link, pressed && styles.pressed]}
    >
      <Text style={styles.text}>{goToLabel(card)}</Text>
    </Pressable>
  );
});

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    link: {
      alignSelf: "flex-start",
      minHeight: 32,
      justifyContent: "center",
      marginLeft: 16,
      marginBottom: 6,
      paddingHorizontal: 10,
      borderRadius: tokens.radiusMd,
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    text: {
      color: theme.accent,
      fontSize: tokens.textUi,
      fontWeight: "600",
    },
  });
}
