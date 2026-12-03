import { Pressable, StyleSheet } from "react-native";
import { type Facing, flipLabel } from "../../call/video";
import { FlipIcon } from "../../components/Icons";
import { tokens } from "../../theme";
import { ON_VIDEO } from "./onVideo";

// As wide as a touch needs.
const SIZE = 44;

// The button on this phone's own picture that switches between its
// front camera and its back one: round, in the on-video colours, in the
// top right corner of whatever it is laid over. Called by the camera it
// goes to.
export default function FlipButton({ facing, onPress }: { facing: Facing; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={flipLabel(facing)}
      testID="voice-flip-camera"
      style={({ pressed }) => [styles.button, pressed && styles.dim]}
    >
      <FlipIcon color={ON_VIDEO.text} size={22} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    position: "absolute",
    top: 8,
    right: 8,
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: ON_VIDEO.fill,
  },
  dim: {
    opacity: tokens.disabled,
  },
});
