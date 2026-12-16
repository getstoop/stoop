import type { CustomEmoji } from "@stoop/gen/stoop/chat/v1/emoji_pb";
import { Image } from "expo-image";
import { useReducedMotion } from "react-native-reanimated";
import { fileSource } from "../api/files";

// A custom emoji's image in a square of `size`, fetched with the session
// as a bearer token (api/files fileSource), as web's CustomEmojiImage.
// An animated one (a GIF, with a PNG still) plays, unless `still` asks for its first frame (the
// composer's list, which loads only stills) or Reduce Motion is on. Hidden from a
// screen reader: the control around it says :name:.
export default function CustomEmojiImage({
  emoji,
  origin,
  token,
  size,
  still = false,
}: {
  emoji: CustomEmoji;
  origin: string;
  token: string;
  size: number;
  still?: boolean;
}) {
  const reduced = useReducedMotion();
  const fileId = still || reduced ? emoji.stillFileId : emoji.fileId;
  return (
    <Image
      source={fileSource(origin, token, fileId)}
      style={{ width: size, height: size }}
      contentFit="contain"
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}
