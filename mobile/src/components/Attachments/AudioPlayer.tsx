import { formatBytes } from "@stoop/core/attachments";
import {
  clipProgress,
  clipSeconds,
  normaliseBars,
  playedBars,
  seekShare,
  speedLabel,
  speedWords,
} from "@stoop/core/clipPlayer";
import type { Attachment } from "@stoop/gen/stoop/chat/v1/message_pb";
import { useState } from "react";
import { type GestureResponderEvent, Pressable, StyleSheet, Text, View } from "react-native";
import { markdown, type Theme, tokens, useTheme } from "../../theme";
import { PauseIcon, PlayIcon } from "../Icons";
import { type AudioPlayback, useAudioFile, useClipSpeed } from "./audio";
import { fewerBars, playerBars } from "./bars";
import ClipBars from "./ClipBars";
import { audioLabel, audioTime, isVoiceClip, positionLabel, positionWords, voiceClipTime } from "./words";

// An audio file in the timeline, as web's: the name and size in a row of
// their own over a player, drawn here rather than the platform's: a
// round Play or Pause in the accent, the track, and the time. Nothing
// plays until Play is tapped, and the screen's playback plays one file
// at a time (audio.ts). Once it has started, a tap or a drag along the
// track moves it there, and a screen reader adjusts the track by a
// tenth. A try that failed says so in the time's place until Play is
// tapped again. A long press anywhere is the row's.
//
// A voice clip (the attachment's `clip`) is web's clip player instead:
// no name over it, its bars in the track's place (core/clipPlayer
// normaliseBars, as many as fit, those played in the accent; ClipBars),
// sought on as the track is, the time against the length the clip
// carries ("0:15 / 0:42", before the player has read the file too), and
// a speed button, 1x, 1.5x, 2x, for every voice clip (audio.ts). One
// with no bars keeps the plain track. A try that failed has no speed
// button, its words taking the room.
export default function AudioPlayer({
  attachment,
  width,
  origin,
  token,
  playback,
  onLongPress,
}: {
  attachment: Attachment;
  width: number;
  origin: string;
  token: string;
  playback: AudioPlayback;
  onLongPress?: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const { state, duration, failed } = useAudioFile(playback, attachment.fileId);
  const speed = useClipSpeed();
  const [trackWidth, setTrackWidth] = useState(0);
  const voiceClip = isVoiceClip(attachment);
  const playing = !!state?.playing;
  const position = state?.position ?? 0;
  const seekable = !!state && duration > 0;
  // A voice clip's length is the one it carries; the player's, read
  // from the file, only when it carries none.
  const total = voiceClip ? clipSeconds(attachment.durationMs, duration) : duration;
  const progress = seekable ? clipProgress(position, total) : 0;
  const bars = voiceClip ? fewerBars(normaliseBars(attachment.waveform), playerBars(width)) : [];

  const seekTo = (event: GestureResponderEvent) => {
    if (trackWidth > 0) {
      playback.seek(attachment.fileId, seekShare(event.nativeEvent.locationX, 0, trackWidth) * total);
    }
  };
  const Icon = playing ? PauseIcon : PlayIcon;
  return (
    <Pressable onLongPress={onLongPress} accessible={false} style={[styles.frame, { width }]}>
      {!voiceClip && (
        <View style={styles.caption}>
          <Text style={styles.name} numberOfLines={1}>
            {attachment.name}
          </Text>
          <Text style={styles.size}>{formatBytes(attachment.size)}</Text>
        </View>
      )}
      <View style={[styles.controls, voiceClip && styles.clipControls]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={audioLabel(attachment, playing)}
          onPress={() => playback.toggle(origin, token, attachment)}
          onLongPress={onLongPress}
          testID="attachment-audio-play"
          style={styles.button}
        >
          <View style={styles.round}>
            <Icon color={theme.onAccent} size={ICON} />
          </View>
        </Pressable>
        <View
          accessible={seekable}
          accessibilityRole="adjustable"
          accessibilityLabel={positionLabel(attachment)}
          accessibilityValue={seekable ? { text: positionWords(voiceClip, position, total) } : undefined}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={({ nativeEvent }) => {
            const step = (nativeEvent.actionName === "increment" ? 1 : -1) * (total / 10);
            playback.seek(attachment.fileId, position + step);
          }}
          onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
          onStartShouldSetResponder={() => seekable}
          onResponderGrant={seekTo}
          onResponderMove={seekTo}
          style={[styles.track, voiceClip && styles.clipTrack]}
        >
          {bars.length > 0 ? (
            <ClipBars bars={bars} played={playedBars(progress, bars.length)} height={BARS} />
          ) : (
            <View style={styles.rail} pointerEvents="none">
              <View style={[styles.fill, { width: `${progress * 100}%` }]} />
            </View>
          )}
        </View>
        <Text
          style={[styles.time, voiceClip && styles.clipTime]}
          numberOfLines={voiceClip ? 1 : undefined}
          testID="attachment-audio-time"
        >
          {failed && !state
            ? "Couldn't play · tap to retry"
            : voiceClip
              ? voiceClipTime(position, total)
              : audioTime(!!state, position, duration)}
        </Text>
        {/* Not beside "Couldn't play": the words need its room. */}
        {voiceClip && !(failed && !state) && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={speedWords(speed)}
            onPress={() => playback.cycleSpeed()}
            onLongPress={onLongPress}
            testID="attachment-audio-speed"
            style={({ pressed }) => [styles.speed, pressed && styles.down]}
          >
            <View style={styles.speedChip}>
              <Text style={styles.speedText} numberOfLines={1}>
                {speedLabel(speed)}
              </Text>
            </View>
          </Pressable>
        )}
      </View>
    </Pressable>
  );
}

// The design's 32 round in a 48 square for the finger, its icon 14.
const BUTTON = 48;
const ROUND = 32;
const ICON = 14;
const RAIL = 4;
// A voice clip's bars at their tallest, and its speed button: wide
// enough for "1.5x", so the row holds still as the speed changes.
const BARS = 28;
const SPEED = 44;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    // Web's .attachment-audio: the image's frame on the panel.
    frame: {
      maxWidth: "100%",
      borderRadius: tokens.radiusMd,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.panel,
      overflow: "hidden",
    },
    // Web's .attachment-bar-static, over the player.
    caption: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: markdown.attachmentBarPadY,
      paddingLeft: markdown.attachmentBarPadStart,
      paddingRight: markdown.attachmentBarPadX,
      borderBottomWidth: 1,
      borderBottomColor: theme.border,
    },
    name: {
      flex: 1,
      color: theme.text,
      fontSize: tokens.textSm,
      fontWeight: "600",
    },
    size: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    controls: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      height: BUTTON,
      paddingRight: 12,
    },
    button: {
      width: BUTTON,
      height: BUTTON,
      alignItems: "center",
      justifyContent: "center",
    },
    round: {
      width: ROUND,
      height: ROUND,
      borderRadius: tokens.radiusPill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.accent,
    },
    // The whole height for the finger; the rail drawn in its middle.
    track: {
      flex: 1,
      height: BUTTON,
      justifyContent: "center",
    },
    rail: {
      height: RAIL,
      borderRadius: tokens.radiusPill,
      backgroundColor: theme.raised,
      overflow: "hidden",
    },
    fill: {
      height: RAIL,
      backgroundColor: theme.accent,
    },
    time: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
      fontVariant: ["tabular-nums"],
    },
    // At a large text size the time gives way, cut short, before the
    // bars lose the room a finger needs or the speed leaves the frame.
    clipTrack: {
      minWidth: BUTTON,
    },
    clipTime: {
      flexShrink: 1,
    },
    // The speed button is the row's end, with its own room for the finger.
    clipControls: {
      paddingRight: 4,
    },
    speed: {
      flexShrink: 0,
      width: SPEED,
      height: BUTTON,
      alignItems: "center",
      justifyContent: "center",
    },
    speedChip: {
      alignSelf: "stretch",
      alignItems: "center",
      paddingVertical: 4,
      borderRadius: tokens.radiusPill,
      backgroundColor: theme.raised,
    },
    speedText: {
      color: theme.text,
      fontSize: tokens.textSm,
      fontWeight: "600",
      fontVariant: ["tabular-nums"],
    },
    down: {
      opacity: 0.85,
    },
  });
}
