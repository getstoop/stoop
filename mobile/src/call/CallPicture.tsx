import { VideoTrack } from "@livekit/react-native";
import { useEffect } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import { StyleSheet, View } from "react-native";
import { useInBackground } from "../hooks/useInBackground";
import type { PictureTrack } from "./livekit";
import { mirrored, type Picture } from "./video";

// One of the call's pictures (video.ts), drawn in whatever box it is
// given and clipped to the box's own corners: filling it, cropped to
// fit (`cover`, a camera in its tile), or whole, with the box's own
// ground around it (`contain`, a shared screen). It is
// LiveKit's view, and the one place a Picture's track is read as what
// livekit.ts put there.
//
// The view is also what the picture is received for: LiveKit's server
// sends a video track only while one of these is mounted for it
// (livekit.ts pictureTrack), in the layer its size needs. So whoever
// draws this draws it only where it can be seen, and unmounts it
// otherwise. In the background, where a call can go on, the view stays
// mounted and the track is let go until the app is back.
//
// This phone's own camera is drawn from the camera itself, with no trip
// through the room, and as a mirror would show it while it is the front
// one (video.ts mirrored). Only the drawing is mirrored: LiveKit sends
// the camera's frames as they are, so everyone else sees them the right
// way round.
export default function CallPicture({
  picture,
  fit = "cover",
  style,
}: {
  picture: Picture;
  fit?: "cover" | "contain";
  style?: StyleProp<ViewStyle>;
}) {
  const track = picture.track as PictureTrack;
  const inBackground = useInBackground();
  useEffect(() => (inBackground ? undefined : track.draw()), [track, inBackground]);
  return (
    <View style={[styles.box, style]} pointerEvents="none">
      <VideoTrack trackRef={track} style={styles.fill} objectFit={fit} mirror={mirrored(picture)} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    overflow: "hidden",
  },
  fill: {
    flex: 1,
  },
});
