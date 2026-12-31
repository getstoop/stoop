import { Pressable, StyleSheet, Text, View } from "react-native";
import { MoreIcon, SearchIcon } from "../../components/Icons";
import Skeleton from "../../components/Skeleton";
import SkeletonBlock from "../../components/SkeletonBlock";
import { type Theme, tokens, useTheme } from "../../theme";
import { searchLabel } from "../Channel/headerActions";
import { optionsLabel } from "./spaceMenuRules";

// The top of the pane: the space's name over how many are in it and
// what it is, the button that searches it and, when the space's menu
// holds anything (`options`), the three dots that open it, dimmed and
// taking no press while a leave is out (`busy`). The name is there as
// soon as a space is picked; the line under it comes with the space's
// channels, a placeholder holding its place while they load (`pending`;
// it pulses with the pane's skeleton, under the same SkeletonPulse).
// When they couldn't be loaded the name stands alone.
export default function PaneHeader({
  name,
  about,
  pending,
  onSearch,
  options,
}: {
  name: string;
  about: string | undefined;
  pending: boolean;
  onSearch: () => void;
  options?: { busy: boolean; onPress: () => void };
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);

  return (
    <View style={styles.header}>
      <View
        style={styles.lines}
        accessible
        accessibilityRole="header"
        accessibilityLabel={about === undefined ? name : `${name}, ${about}`}
      >
        <Text style={styles.name} numberOfLines={1}>
          {name}
        </Text>
        {about !== undefined ? (
          <Text style={styles.about} numberOfLines={1}>
            {about}
          </Text>
        ) : pending ? (
          <Skeleton silent style={styles.pending}>
            <SkeletonBlock width="70%" height={tokens.textUi} />
          </Skeleton>
        ) : null}
      </View>
      <View style={styles.buttons}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={searchLabel(name)}
          testID="space-search"
          onPress={onSearch}
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
        >
          <SearchIcon color={theme.textMuted} size={22} />
        </Pressable>
        {options && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={optionsLabel(name)}
            testID="space-options"
            disabled={options.busy}
            onPress={options.onPress}
            style={({ pressed }) => [styles.button, options.busy && styles.busy, pressed && styles.pressed]}
          >
            <MoreIcon color={theme.textMuted} size={22} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

function makeStyles(theme: Theme) {
  const aboutHeight = tokens.textUi * tokens.leadingUi;
  return StyleSheet.create({
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingTop: 14,
      paddingRight: 8,
      paddingBottom: 8,
      paddingLeft: 20,
    },
    lines: {
      flex: 1,
      gap: 2,
    },
    name: {
      color: theme.text,
      fontSize: tokens.textXl,
      lineHeight: tokens.textXl * tokens.leadingTight,
      fontWeight: "700",
    },
    about: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
      lineHeight: aboutHeight,
    },
    // The about line's height, so the header doesn't move when it lands.
    pending: {
      height: aboutHeight,
      justifyContent: "center",
    },
    // Side by side: each button's 44 leaves room enough around its icon.
    buttons: {
      flexDirection: "row",
    },
    button: {
      width: 44,
      height: 44,
      borderRadius: tokens.radiusPill,
      alignItems: "center",
      justifyContent: "center",
    },
    busy: {
      opacity: tokens.disabled,
    },
    pressed: {
      backgroundColor: theme.hover,
    },
  });
}
