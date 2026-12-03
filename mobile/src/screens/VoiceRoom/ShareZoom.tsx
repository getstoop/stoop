import { useState } from "react";
import { StyleSheet, View } from "react-native";
import {
  GestureDetector,
  GestureStateManager,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withDecay, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import CallPicture from "../../call/CallPicture";
import type { Picture } from "../../call/video";
import { tokens } from "../../theme";
import { clamp, fitted, MAX_ZOOM, panLimit, SHARE_ASPECT, zoomAbout } from "./shareRules";

const DOUBLE_TAP_SCALE = 2.5;
// As the picture viewer's (components/Viewer/Page.tsx): the library's
// own gap between a double tap's taps misses many, and a thumb's two
// taps seldom land on one point.
const DOUBLE_TAP_DELAY = 300;
const DOUBLE_TAP_SLOP = 40;

// A share full screen: the whole of it, as large as the box takes, that
// a pinch zooms about the fingers and, zoomed, a drag moves, as far as
// its edges (shareRules). A double tap zooms in on that spot, or back
// out. The gestures are the picture viewer's (components/Viewer/Page.tsx).
//
// Zooming resizes and moves the picture's own box instead of scaling it
// with a transform: Android draws video on a surface of its own, which
// follows its view's box and not a transform over it. The size LiveKit
// is asked for follows the box too, so a share zoomed into is received
// sharper where its owner sends more than one size.
export default function ShareZoom({
  share,
  width,
  height,
  label,
}: {
  share: Picture;
  // The box it is drawn in.
  width: number;
  height: number;
  label: string;
}) {
  const [zoomed, setZoomed] = useState(false);
  const shown = fitted(share.aspect ?? SHARE_ASPECT, { width, height });
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const start = useSharedValue({ scale: 1, x: 0, y: 0, focalX: 0, focalY: 0 });

  const rest = () => {
    "worklet";
    scale.value = withTiming(1, { duration: tokens.dur });
    x.value = withTiming(0, { duration: tokens.dur });
    y.value = withTiming(0, { duration: tokens.dur });
    scheduleOnRN(setZoomed, false);
  };

  const pinch = usePinchGesture({
    onActivate: (event) => {
      // Android's pinch also takes a tap then a drag; two fingers only.
      if (event.numberOfPointers < 2) {
        GestureStateManager.fail(event.handlerTag);
        return;
      }
      start.value = {
        scale: scale.value,
        x: x.value,
        y: y.value,
        focalX: event.focalX - width / 2,
        focalY: event.focalY - height / 2,
      };
    },
    onUpdate: (event) => {
      if (event.numberOfPointers < 2) return;
      const from = start.value;
      const next = Math.min(MAX_ZOOM, Math.max(1, from.scale * event.scale));
      const moved = zoomAbout(from, { x: from.focalX, y: from.focalY }, next);
      // The fingers' midpoint may itself move: the share goes with it.
      const carriedX = event.focalX - width / 2 - from.focalX;
      const carriedY = event.focalY - height / 2 - from.focalY;
      const limit = panLimit(shown, next, { width, height });
      x.value = clamp(moved.x + carriedX, limit.x);
      y.value = clamp(moved.y + carriedY, limit.y);
      scale.value = next;
    },
    onDeactivate: () => {
      scheduleOnRN(setZoomed, scale.value > 1);
    },
  });

  const pan = usePanGesture({
    enabled: zoomed,
    maxPointers: 1,
    onActivate: () => {
      start.value = { ...start.value, x: x.value, y: y.value };
    },
    onUpdate: (event) => {
      const limit = panLimit(shown, scale.value, { width, height });
      x.value = clamp(start.value.x + event.translationX, limit.x);
      y.value = clamp(start.value.y + event.translationY, limit.y);
    },
    onDeactivate: (event) => {
      const limit = panLimit(shown, scale.value, { width, height });
      x.value = withDecay({ velocity: event.velocityX, clamp: [-limit.x, limit.x] });
      y.value = withDecay({ velocity: event.velocityY, clamp: [-limit.y, limit.y] });
    },
  });

  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    maxDelay: DOUBLE_TAP_DELAY,
    maxDistance: DOUBLE_TAP_SLOP,
    onActivate: (event) => {
      if (scale.value > 1) {
        rest();
        return;
      }
      // The tapped spot stays where it was, inside the edges.
      const moved = zoomAbout(
        { scale: 1, x: 0, y: 0 },
        { x: event.x - width / 2, y: event.y - height / 2 },
        DOUBLE_TAP_SCALE,
      );
      const limit = panLimit(shown, DOUBLE_TAP_SCALE, { width, height });
      scale.value = withTiming(DOUBLE_TAP_SCALE, { duration: tokens.dur });
      x.value = withTiming(clamp(moved.x, limit.x), { duration: tokens.dur });
      y.value = withTiming(clamp(moved.y, limit.y), { duration: tokens.dur });
      scheduleOnRN(setZoomed, true);
    },
  });

  const gesture = useSimultaneousGestures(pinch, pan, doubleTap);

  const placed = useAnimatedStyle(() => {
    const wide = shown.width * scale.value;
    const tall = shown.height * scale.value;
    return {
      width: wide,
      height: tall,
      left: (width - wide) / 2 + x.value,
      top: (height - tall) / 2 + y.value,
    };
  });

  return (
    <GestureDetector gesture={gesture}>
      {/* Untransformed, so the fingers' points are the box's. */}
      <View style={{ width, height }} accessible accessibilityRole="image" accessibilityLabel={label}>
        <Animated.View style={[styles.picture, placed]}>
          <CallPicture picture={share} fit="contain" style={styles.fill} />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  picture: {
    position: "absolute",
  },
  fill: {
    flex: 1,
  },
});
