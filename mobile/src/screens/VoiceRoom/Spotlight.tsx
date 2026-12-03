import { Pressable, StyleSheet, Text, View } from "react-native";
import CallPicture from "../../call/CallPicture";
import type { Picture } from "../../call/video";
import { ExpandIcon } from "../../components/Icons";
import { tokens } from "../../theme";
import { ON_VIDEO } from "./onVideo";
import { shareLabel } from "./shareRules";

// How far the name grows with the system's text size, as a tile's.
const NAME_SCALE = 1.5;

// The share on top of the Stage: someone's screen, the whole of it, in
// a 16:9 box as wide as the Stage with a tile's corners, on black where
// its own shape leaves room. Whose it is sits on a plate in the lower
// left corner, as a tile's name does, and a small mark in the lower
// right says it opens: the whole box is one button, which shows the
// share full screen (ShareScreen).
export default function Spotlight({
  share,
  name,
  width,
  onOpen,
}: {
  share: Picture;
  // Its owner's name.
  name: string;
  width: number;
  onOpen: () => void;
}) {
  const label = shareLabel(name);
  return (
    <Pressable
      style={[styles.box, { width, height: Math.round((width * 9) / 16) }]}
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Opens full screen"
    >
      <CallPicture picture={share} fit="contain" style={styles.picture} />
      <View style={styles.foot} pointerEvents="none">
        <View style={styles.plate}>
          <Text style={styles.words} maxFontSizeMultiplier={NAME_SCALE} numberOfLines={1}>
            {label}
          </Text>
        </View>
        <View style={styles.expand}>
          <ExpandIcon color={ON_VIDEO.text} size={16} />
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: tokens.radiusLg,
    // A share is looked at on black, whatever the theme.
    backgroundColor: "#000000",
  },
  picture: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: tokens.radiusLg,
  },
  foot: {
    position: "absolute",
    left: 8,
    right: 8,
    bottom: 8,
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 8,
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
  expand: {
    padding: 5,
    borderRadius: tokens.radius,
    backgroundColor: ON_VIDEO.fill,
  },
});
