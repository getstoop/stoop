import { StyleSheet, View } from "react-native";
import { type Theme, useTheme } from "../../theme";

// How far a file sent in parts has got, as a thin bar along the bottom
// edge of its item in the composer's strip (AttachmentStrip), which
// clips it to the item's corners. In the accent while the upload moves,
// muted while it waits out a dropped connection, the bar keeping its
// place. Drawn only: the item says the same in its accessibility value.
export default function UploadBar({
  progress,
  muted,
  onMedia = false,
}: {
  // 0 to 1.
  progress: number;
  muted: boolean;
  // Over a thumbnail's scrim, where the track is a light wash.
  onMedia?: boolean;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const width = `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%` as const;
  return (
    <View style={[styles.track, onMedia && styles.onMedia]} pointerEvents="none">
      <View style={[styles.done, { width }, muted && styles.muted]} />
    </View>
  );
}

const HEIGHT = 4;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    track: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      height: HEIGHT,
      backgroundColor: theme.border,
    },
    onMedia: {
      backgroundColor: "rgba(255, 255, 255, 0.25)",
    },
    done: {
      height: HEIGHT,
      backgroundColor: theme.accent,
    },
    muted: {
      backgroundColor: theme.textMuted,
    },
  });
}
