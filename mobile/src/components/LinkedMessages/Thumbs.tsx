import type { Attachment } from "@stoop/gen/stoop/chat/v1/message_pb";
import { Image } from "expo-image";
import { StyleSheet, View } from "react-native";
import { fileSource } from "../../api/files";
import { tokens, useTheme } from "../../theme";

// A linked message's images as small squares under its words, from their
// thumbnails where the server made one.
export default function Thumbs({ images, origin, token }: { images: Attachment[]; origin: string; token: string }) {
  const theme = useTheme();
  return (
    <View style={styles.row}>
      {images.map((image) => (
        <Image
          key={image.fileId}
          source={fileSource(origin, token, image.thumbnailFileId || image.fileId)}
          style={[styles.thumb, { backgroundColor: theme.raised }]}
          contentFit="cover"
        />
      ))}
    </View>
  );
}

// Web's .linked-message-thumbs.
const SIDE = 48;

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    gap: 4,
  },
  thumb: {
    width: SIDE,
    height: SIDE,
    borderRadius: tokens.radiusSm,
  },
});
