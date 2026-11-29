import { clipProgress, normaliseBars, playedBars } from "@stoop/core/clipPlayer";
import { clipLength } from "@stoop/core/clips";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type ViewStyle } from "react-native";
import { type AudioPlayback, useAudioFile } from "../../components/Attachments/audio";
import { PauseIcon, PlayIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import { canRetry, fewerBars } from "./recording";
import type { PendingFile } from "./useAttachments";

// A recorded voice clip the composer holds, in the strip of its files:
// Play or Pause, its bars (core/clipPlayer normaliseBars, half of the 64
// drawn, those played in the accent) and its length, a spinner in the
// length's place while it uploads. It plays from the recording still on
// the phone, on the screen's one audio player (audio.ts toggleLocal), so
// it can be heard before it is sent. One whose upload failed says why
// over Try again, which uploads the same recording once more (none for
// one refused before uploading, as too big). The strip
// draws the remove × over its corner, as on any file.
export default function PendingClip({
  file,
  raised,
  playback,
  onRetry,
}: {
  file: PendingFile;
  // The chip's fill: solid, or translucent on glass.
  raised: ViewStyle;
  playback: AudioPlayback;
  onRetry: (key: string) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const { state } = useAudioFile(playback, file.key);
  const durationMs = file.clip?.durationMs ?? 0;
  const length = clipLength(durationMs);
  if (file.error) {
    return (
      <View style={[styles.chip, styles.failed]}>
        <Text numberOfLines={2} style={styles.reason} accessibilityRole="alert">
          {file.error}
        </Text>
        {canRetry(file) && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Try again"
            accessibilityHint="Uploads the voice clip again"
            onPress={() => onRetry(file.key)}
            // A line of text; a 44 touch target.
            hitSlop={{ top: 14, bottom: 12, left: 10, right: 10 }}
            testID="clip-retry"
          >
            <Text style={styles.retry}>Try again</Text>
          </Pressable>
        )}
      </View>
    );
  }
  const uploading = !file.fileId;
  const playing = !!state?.playing;
  const bars = fewerBars(normaliseBars(file.clip?.waveform ?? []), BARS);
  const played = playedBars(clipProgress(state?.position ?? 0, durationMs / 1000), bars.length);
  const Icon = playing ? PauseIcon : PlayIcon;
  return (
    <View style={[styles.chip, styles.row, raised]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${playing ? "Pause" : "Play"} voice clip${length ? `, ${length}` : ""}${uploading ? ", uploading" : ""}`}
        onPress={() => playback.toggleLocal(file.key, file.uri)}
        testID="clip-play"
        style={styles.button}
      >
        <View style={styles.round}>
          <Icon color={theme.onAccent} size={14} />
        </View>
      </Pressable>
      <View style={styles.bars} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {bars.map((height, index) => (
          <View
            // biome-ignore lint/suspicious/noArrayIndexKey: a bar is its place in the clip
            key={index}
            style={[styles.bar, { height: height * BAR_HEIGHT }, index < played && styles.played]}
          />
        ))}
      </View>
      {uploading ? (
        <ActivityIndicator color={theme.textMuted} size="small" />
      ) : (
        <Text style={styles.length}>{length}</Text>
      )}
    </View>
  );
}

// How many bars are drawn, and how tall the loudest.
const BARS = 32;
const BAR_HEIGHT = 28;
// The design's 32 round in a 44 square for the finger.
const BUTTON = 44;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    chip: {
      width: 244,
      height: 64,
      borderRadius: tokens.radiusLg,
    },
    // Room at the right for the strip's remove ×.
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingLeft: 4,
      paddingRight: 28,
    },
    button: {
      width: BUTTON,
      height: BUTTON,
      alignItems: "center",
      justifyContent: "center",
    },
    round: {
      width: 32,
      height: 32,
      borderRadius: tokens.radiusPill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.accent,
    },
    bars: {
      flex: 1,
      height: BAR_HEIGHT,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    bar: {
      width: 2,
      borderRadius: tokens.radiusPill,
      backgroundColor: theme.textMuted,
    },
    played: {
      backgroundColor: theme.accent,
    },
    length: {
      minWidth: 30,
      color: theme.textMuted,
      fontSize: 12,
      fontVariant: ["tabular-nums"],
    },
    failed: {
      justifyContent: "center",
      gap: 4,
      paddingLeft: 12,
      paddingRight: 28,
      backgroundColor: theme.dangerSoft,
      borderWidth: 1.5,
      borderColor: theme.danger,
    },
    reason: {
      color: theme.danger,
      fontSize: 12,
    },
    retry: {
      color: theme.accent,
      fontSize: 13,
      fontWeight: "600",
      textDecorationLine: "underline",
    },
  });
}
