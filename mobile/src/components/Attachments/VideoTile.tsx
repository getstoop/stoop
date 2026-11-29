import { attachmentLabel, formatBytes } from "@stoop/core/attachments";
import { clipLength } from "@stoop/core/clips";
import { type Attachment, ClipKind } from "@stoop/gen/stoop/chat/v1/message_pb";
import { Image } from "expo-image";
import { useContext, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { cachedPoster, requestPoster } from "../../api/posters";
import { markdown, type Theme, tokens, useTheme } from "../../theme";
import { PlayIcon, ScreenIcon } from "../Icons";
import { ViewerContext } from "../Viewer/useViewer";
import type { Box } from "./layout";

// A video in the timeline: web's frame on black with its first frame
// (api/posters; black until it comes, or if it doesn't), letterboxed
// alone as web's is and filling a grid's tile as a picture does, under
// its round play badge, and, alone, web's bar with the name (a clip's
// kind and length) and size over its foot, always shown. One whose
// length the server knows (a clip) wears it at the lower left, over the
// bar, as web's does: white on a dark pill whatever the theme, with a
// small screen before it on a screen recording. Not a player: nothing
// plays here. A tap opens the viewer, which plays it (ViewerContext); a
// long press is the row's.
export default function VideoTile({
  attachment,
  box,
  label,
  origin,
  token,
  tile = false,
  onLongPress,
}: {
  attachment: Attachment;
  box: Box;
  label: string;
  origin: string;
  token: string;
  tile?: boolean;
  onLongPress?: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const view = useContext(ViewerContext);
  const poster = usePoster(origin, token, attachment.fileId);
  const length = clipLength(attachment.durationMs);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={view && !tile ? `${label}. Plays full screen` : label}
      accessibilityHint={view && tile ? "Plays full screen" : undefined}
      onPress={view ? () => view(attachment) : undefined}
      onLongPress={onLongPress}
      disabled={!view && !onLongPress}
      testID={poster ? "attachment-video-poster" : "attachment-video"}
      style={[styles.frame, box]}
    >
      {poster && (
        <Image
          source={{ uri: poster }}
          recyclingKey={attachment.fileId}
          contentFit={tile ? "cover" : "contain"}
          style={StyleSheet.absoluteFill}
        />
      )}
      <View style={styles.badge}>
        <PlayIcon color={theme.text} size={BADGE_ICON} />
      </View>
      <View style={styles.foot}>
        {length !== "" && (
          <View style={styles.length} testID="attachment-video-length">
            {attachment.clip === ClipKind.SCREEN && <ScreenIcon color={ON_VIDEO} size={LENGTH_ICON} />}
            <Text style={styles.lengthText}>{length}</Text>
          </View>
        )}
        {!tile && (
          <View style={styles.bar}>
            <Text style={styles.name} numberOfLines={1}>
              {attachmentLabel(attachment)}
            </Text>
            <Text style={styles.size}>{formatBytes(attachment.size)}</Text>
          </View>
        )}
      </View>
    </Pressable>
  );
}

// The video's first frame from disk, or asked for while the tile is
// drawn.
function usePoster(origin: string, token: string, fileId: string) {
  const [poster, setPoster] = useState(() => cachedPoster(fileId));
  useEffect(() => {
    if (poster) return;
    return requestPoster(origin, token, fileId, setPoster);
  }, [origin, token, fileId, poster]);
  return poster;
}

// Web's .attachment-video-play: a 20 icon in 8 of padding.
const BADGE_ICON = 20;
// Over video, whatever the theme (web's --on-video-fill and
// .attachment-video-length).
const ON_VIDEO = "#ffffff";
const ON_VIDEO_FILL = "rgba(0, 0, 0, 0.6)";
const LENGTH_ICON = 12;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    // Web's .attachment-video: the 1px border and the 8 radius, on black
    // in every theme, as web's letterbox is.
    frame: {
      alignItems: "center",
      justifyContent: "center",
      borderRadius: tokens.radiusMd,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: "#000000",
      overflow: "hidden",
    },
    badge: {
      padding: 8,
      borderRadius: tokens.radiusPill,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.raised,
    },
    // Web's .attachment-bar, over the foot. Its background is the canvas
    // at 85% (a color-mix in attachments.css, which the generator can't
    // carry): the hex's alpha byte.
    // The length over the bar, along the tile's foot.
    foot: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
    },
    length: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      margin: 6,
      paddingVertical: 2,
      paddingHorizontal: 8,
      borderRadius: tokens.radiusPill,
      backgroundColor: ON_VIDEO_FILL,
    },
    lengthText: {
      color: ON_VIDEO,
      fontSize: tokens.textSm,
      fontWeight: "600",
      fontVariant: ["tabular-nums"],
    },
    bar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: markdown.attachmentBarPadY,
      paddingLeft: markdown.attachmentBarPadStart,
      paddingRight: markdown.attachmentBarPadX,
      backgroundColor: `${theme.canvas}d9`,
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
  });
}
