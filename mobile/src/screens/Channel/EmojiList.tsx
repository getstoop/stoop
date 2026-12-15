import type { EmojiSuggestion } from "@stoop/core/customEmoji";
import { isLiquidGlassAvailable } from "expo-glass-effect";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import CustomEmojiImage from "../../customEmoji/CustomEmojiImage";
import { type Theme, useTheme } from "../../theme";
import Surface from "./Surface";

// The emoji the composer offers while a :name is typed (useEmojiQuery),
// drawn over the composer's card as the mention list is, in its surface
// and its rows: the emoji in the avatar's column (a custom one's still
// image) and its :name:. No row is chosen ahead: only a tap picks, as
// Return makes a new line.

const ROW = 52;
// Four rows and half the next, so a list that scrolls says so.
const SHOWN = 4.5;
const MARK = 32;

export default function EmojiList({
  suggestions,
  onPick,
  origin,
  token,
}: {
  suggestions: EmojiSuggestion[];
  onPick: (suggestion: EmojiSuggestion) => void;
  origin: string;
  token: string;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const glass = Platform.OS === "ios" && isLiquidGlassAvailable();

  return (
    <Surface glass={glass} style={styles.list}>
      <ScrollView keyboardShouldPersistTaps="always" testID="emoji-list">
        {suggestions.map((suggestion) => {
          const name = suggestion.kind === "custom" ? suggestion.emoji.name : suggestion.shortcode.code;
          return (
            <Pressable
              key={suggestion.kind === "custom" ? suggestion.emoji.id : `standard:${name}`}
              accessibilityRole="button"
              accessibilityLabel={`:${name}:`}
              onPress={() => onPick(suggestion)}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <View style={styles.mark}>
                {suggestion.kind === "custom" ? (
                  <CustomEmojiImage emoji={suggestion.emoji} origin={origin} token={token} size={MARK} still />
                ) : (
                  <Text style={styles.standard}>{suggestion.shortcode.emoji}</Text>
                )}
              </View>
              <Text numberOfLines={1} style={styles.name}>
                :{name}:
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </Surface>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    list: {
      maxHeight: ROW * SHOWN + 8,
      borderRadius: 20,
      padding: 4,
    },
    row: {
      minHeight: ROW,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 14,
    },
    pressed: {
      backgroundColor: theme.accentSoft,
    },
    mark: {
      width: MARK,
      height: MARK,
      alignItems: "center",
      justifyContent: "center",
    },
    standard: {
      fontSize: 24,
    },
    name: {
      flex: 1,
      color: theme.text,
      fontSize: 15,
      fontWeight: "600",
    },
  });
}
