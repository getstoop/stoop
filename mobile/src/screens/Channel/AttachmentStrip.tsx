import { formatBytes } from "@stoop/core/attachments";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View, type ViewStyle } from "react-native";
import type { AudioPlayback } from "../../components/Attachments/audio";
import { CloseIcon, FileIcon, PlayIcon, RetryIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import { pendingName } from "./cameraClip";
import PendingClip from "./PendingClip";
import { canRetry, isRecording } from "./recording";
import UploadBar from "./UploadBar";
import type { PendingFile } from "./useAttachments";

// The files the composer holds, along the top of its card, as the
// attaching mockup draws them: a photo or a video as a 64pt thumbnail (a
// video as a play mark with its length, there being no frame to show
// without decoding it), any other file as a chip with its name and size,
// and each with a remove × at its corner. A spinner covers a thumbnail
// while it uploads, and a chip says so in its size's place. A file
// large enough to go in parts (useAttachments `progress`) says how far
// it is: the percentage takes the spinner's place on a thumbnail and
// follows "Uploading…" on a chip, with a thin bar along the item's
// bottom edge (UploadBar); while the connection is down the bar keeps
// its place and turns muted, and the chip reads "Reconnecting…". One that
// failed is drawn as a chip in the danger colours with the reason there,
// until it is removed; one whose upload failed also has a round retry
// button, which uploads the same file again (one in parts carries on
// from the bytes the server kept). A voice
// clip recorded here is a chip of its own, which plays (PendingClip); a camera clip is the video the camera
// took, drawn as any video and read as "Camera clip, 0:18". Scrolls
// sideways when the files outrun the card, taps landing without putting
// the keyboard away.

export default function AttachmentStrip({
  files,
  raised,
  playback,
  onRemove,
  onRetry,
}: {
  files: PendingFile[];
  // The chip's fill: solid, or translucent on glass.
  raised: ViewStyle;
  // The screen's audio player, which a recorded clip plays on.
  playback: AudioPlayback;
  onRemove: (key: string) => void;
  // A file whose upload failed, to upload again.
  onRetry: (key: string) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      contentContainerStyle={styles.strip}
      accessibilityRole="list"
      accessibilityLabel="Attached files"
      testID="attachment-strip"
    >
      {files.map((file) => {
        const uploading = !file.fileId && !file.error;
        const media = (file.kind === "image" || file.kind === "video") && !file.error;
        const voiceClip = isRecording(file);
        const name = pendingName(file);
        // A file going up in parts, how far it is, and whether it waits
        // on the connection.
        const inParts = uploading && file.progress !== undefined;
        const percent = Math.round((file.progress ?? 0) * 100);
        const waiting = uploading && !!file.reconnecting;
        const retriable = !voiceClip && canRetry(file);
        const label = file.error
          ? `${name}, ${file.error}`
          : waiting
            ? `${name}, reconnecting`
            : uploading
              ? `${name}, uploading`
              : name;
        const progress = inParts
          ? ({ accessibilityRole: "progressbar", accessibilityValue: { min: 0, max: 100, now: percent } } as const)
          : null;
        return (
          <View key={file.key} style={voiceClip ? null : media ? styles.thumb : [styles.chip, retriable && styles.wide]}>
            {voiceClip ? (
              <PendingClip file={file} raised={raised} playback={playback} onRetry={onRetry} />
            ) : media ? (
              // The thumbnail and the chip are keyed apart, so a photo
              // that fails is given a new view for its chip. Without the
              // keys the thumbnail's view becomes the chip's unlabelled
              // frame, and Android never clears a label once set
              // (BaseViewManager updateViewContentDescription), so the
              // frame went on reading "163.jpg, uploading" over the
              // reason.
              <View key="media" accessible accessibilityLabel={label} {...progress} style={styles.media}>
                {file.kind === "image" ? (
                  <Image source={{ uri: file.uri }} style={styles.image} resizeMode="cover" />
                ) : (
                  <>
                    <PlayIcon color={theme.textMuted} />
                    {file.duration !== undefined && <Text style={styles.length}>{duration(file.duration)}</Text>}
                  </>
                )}
              </View>
            ) : (
              <View
                key="chip"
                style={[styles.fill, raised, file.error ? styles.failed : null, retriable && styles.withRetry]}
              >
                <View
                  accessible
                  accessibilityLabel={label}
                  {...progress}
                  style={[styles.chipBody, retriable && styles.beforeRetry]}
                >
                  {file.kind === "image" && file.error ? (
                    <Image source={{ uri: file.uri }} style={styles.small} resizeMode="cover" />
                  ) : (
                    <FileIcon color={theme.textMuted} />
                  )}
                  <View style={styles.words}>
                    <Text numberOfLines={1} style={styles.name}>
                      {name}
                    </Text>
                    {/* A reason may take a second line: "Too big — 500 MB
                        max" is wider than the chip, and the limit is the
                        part that has to be read. */}
                    <Text numberOfLines={file.error ? 2 : 1} style={file.error ? styles.reason : styles.meta}>
                      {file.error ??
                        (waiting
                          ? "Reconnecting…"
                          : inParts
                            ? `Uploading… ${percent}%`
                            : uploading
                              ? "Uploading…"
                              : file.size !== undefined
                                ? formatBytes(file.size)
                                : "")}
                    </Text>
                  </View>
                </View>
                {retriable && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Retry ${name}`}
                    accessibilityHint="Carries on with the upload"
                    onPress={() => onRetry(file.key)}
                    testID="attachment-retry"
                    style={({ pressed }) => [styles.retry, pressed && styles.down]}
                  >
                    <RetryIcon color={theme.text} />
                  </Pressable>
                )}
                {inParts && <UploadBar progress={file.progress ?? 0} muted={waiting} />}
              </View>
            )}
            {uploading && media && (
              <View style={styles.busy} pointerEvents="none">
                {inParts ? (
                  <>
                    <Text style={[styles.percent, waiting && styles.dimmed]}>{percent}%</Text>
                    <UploadBar progress={file.progress ?? 0} muted={waiting} onMedia />
                  </>
                ) : (
                  <ActivityIndicator color="#ffffff" />
                )}
              </View>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={voiceClip ? "Remove voice clip" : `Remove ${name}`}
              onPress={() => onRemove(file.key)}
              // Drawn at 24; a 40 touch target.
              hitSlop={8}
              style={({ pressed }) => [styles.remove, pressed && styles.down]}
            >
              <CloseIcon color={theme.surface} size={12} />
            </Pressable>
          </View>
        );
      })}
    </ScrollView>
  );
}

// A video's length as m:ss.
function duration(ms: number) {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    // Room above and at the end for the last remove × to sit over the
    // corner unclipped.
    strip: {
      gap: 8,
      paddingTop: 6,
      paddingBottom: 2,
      paddingLeft: 2,
      paddingRight: 6,
    },
    thumb: {
      width: 64,
      height: 64,
    },
    media: {
      flex: 1,
      borderRadius: tokens.radiusLg,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.raised,
    },
    image: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    },
    length: {
      position: "absolute",
      left: 6,
      bottom: 4,
      color: theme.text,
      fontSize: 11,
      fontWeight: "600",
    },
    chip: {
      width: 168,
      height: 64,
    },
    // Room for the retry button beside the words.
    wide: {
      width: 212,
    },
    // The chip itself, clipping the progress bar to its corners; the
    // remove × sits outside it.
    fill: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      borderRadius: tokens.radiusLg,
      overflow: "hidden",
    },
    withRetry: {
      gap: 10,
      paddingRight: 20,
    },
    chipBody: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingLeft: 10,
      paddingRight: 28,
    },
    beforeRetry: {
      paddingRight: 0,
    },
    // The design's 44 round, which is the touch target too.
    retry: {
      width: 44,
      height: 44,
      borderRadius: tokens.radiusPill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.raised,
    },
    failed: {
      backgroundColor: theme.dangerSoft,
      borderWidth: 1.5,
      borderColor: theme.danger,
    },
    small: {
      width: 32,
      height: 32,
      borderRadius: tokens.radiusSm,
    },
    words: {
      flex: 1,
      gap: 2,
    },
    name: {
      color: theme.text,
      fontSize: 13,
      fontWeight: "600",
    },
    meta: {
      color: theme.textMuted,
      fontSize: 12,
    },
    reason: {
      color: theme.danger,
      fontSize: 12,
    },
    busy: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      borderRadius: tokens.radiusLg,
      overflow: "hidden",
      backgroundColor: "rgba(0, 0, 0, 0.45)",
      alignItems: "center",
      justifyContent: "center",
    },
    // On the scrim, as the spinner is.
    percent: {
      color: "#ffffff",
      fontSize: 13,
      fontWeight: "600",
      fontVariant: ["tabular-nums"],
    },
    dimmed: {
      opacity: 0.8,
    },
    remove: {
      position: "absolute",
      top: -4,
      right: -4,
      width: 24,
      height: 24,
      borderRadius: tokens.radiusPill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.text,
    },
    down: {
      opacity: 0.85,
    },
  });
}
