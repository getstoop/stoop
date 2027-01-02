import { StyleSheet, View } from "react-native";
import { useKeyboardHeight } from "../../hooks/useKeyboardHeight";
import { useTheme } from "../../theme";
import { PILL } from "./Composer";
import EdgeFade from "./EdgeFade";

// The screen's surface behind the typing line while the keyboard is up,
// so rows scrolled under the composer don't show through the words:
// solid to the composer's foot, then fading out behind the composer, no
// higher than the pill, its shortest. It starts at the dock's own foot,
// which is under the keys and has the same surface below it, so it has no
// edge there to see. With the keyboard down the foot's edge does this
// (ComposerDock). It watches the keyboard itself, as KeyboardDown.
export default function TypingBacking({ composerBottom }: { composerBottom: number }) {
  const { surface } = useTheme();
  if (useKeyboardHeight() === 0) return null;
  return (
    <View style={[styles.backing, { height: composerBottom + PILL }]} pointerEvents="none">
      <View style={styles.fade}>
        <EdgeFade edge="bottom" height={PILL} />
      </View>
      <View style={{ height: composerBottom, backgroundColor: surface }} />
    </View>
  );
}

const styles = StyleSheet.create({
  backing: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
  },
  fade: {
    height: PILL,
  },
});
