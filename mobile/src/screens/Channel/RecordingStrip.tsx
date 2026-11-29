import { useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { StopIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import { recordingClock } from "./recording";
import type { MeterStore } from "./useVoiceRecorder";

// What the composer's card holds while a voice clip is recorded, in the
// field's and the buttons' place: a dot, the time so far, the level as
// it is heard, and the limit, which for its last thirty seconds is what
// is left, in the accent; under them Discard and Stop. The time and
// the level are read from the recorder's meter here, so only this is
// drawn again as they move; the start and the end are said to a screen
// reader by the composer, and the ticking time is not.
export default function RecordingStrip({
  meter,
  onStop,
  onDiscard,
}: {
  meter: MeterStore;
  onStop: () => void;
  onDiscard: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const { elapsedMs, limitMs, levels } = useSyncExternalStore(meter.subscribe, meter.get);
  const clock = recordingClock(elapsedMs, limitMs);
  return (
    <View accessibilityLabel="Voice clip" testID="recording-strip">
      <View style={styles.readings}>
        <View style={styles.dot} />
        <Text style={styles.time} accessibilityLabel={`Recorded ${clock.elapsed}`} testID="recording-time">
          {clock.elapsed}
        </Text>
        <View style={styles.levels} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          {levels.map((level, index) => (
            // The bars are a fixed row of places, the newest last.
            // biome-ignore lint/suspicious/noArrayIndexKey: a place in the row, not an item
            <View key={index} style={[styles.level, { height: LOW + level * (HIGH - LOW) }]} />
          ))}
        </View>
        <Text style={[styles.limit, clock.closing && styles.closing]} testID="recording-limit">
          {clock.limit}
        </Text>
      </View>
      <View style={styles.buttons}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Discard recording"
          onPress={onDiscard}
          testID="recording-discard"
          style={({ pressed }) => [styles.discard, pressed && styles.down]}
        >
          <Text style={styles.discardText}>Discard</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Stop recording"
          onPress={onStop}
          testID="recording-stop"
          style={({ pressed }) => [styles.stop, pressed && styles.down]}
        >
          <StopIcon color={theme.onAccent} size={18} />
          <Text style={styles.stopText}>Stop</Text>
        </Pressable>
      </View>
    </View>
  );
}

// A level bar's height at silence and at full.
const LOW = 3;
const HIGH = 28;
// Tall enough to tap.
const BUTTON = 44;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    readings: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      height: BUTTON,
      paddingHorizontal: 10,
    },
    dot: {
      width: 10,
      height: 10,
      borderRadius: tokens.radiusPill,
      backgroundColor: theme.danger,
    },
    time: {
      minWidth: 40,
      color: theme.text,
      fontSize: 17,
      fontWeight: "600",
      fontVariant: ["tabular-nums"],
    },
    levels: {
      flex: 1,
      height: HIGH,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      overflow: "hidden",
    },
    level: {
      width: 3,
      borderRadius: tokens.radiusPill,
      backgroundColor: theme.accent,
    },
    limit: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
      fontVariant: ["tabular-nums"],
    },
    closing: {
      color: theme.accent,
      fontWeight: "600",
    },
    buttons: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    discard: {
      height: BUTTON,
      justifyContent: "center",
      paddingHorizontal: 14,
    },
    discardText: {
      color: theme.text,
      fontSize: tokens.textUi,
      fontWeight: "600",
    },
    stop: {
      height: BUTTON,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 18,
      borderRadius: tokens.radiusPill,
      backgroundColor: theme.accent,
    },
    stopText: {
      color: theme.onAccent,
      fontSize: tokens.textUi,
      fontWeight: "700",
    },
    down: {
      opacity: 0.85,
    },
  });
}
