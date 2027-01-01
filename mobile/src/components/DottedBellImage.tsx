import { useEffect, useRef, useState } from "react";
import { type ImageURISource, PixelRatio, StyleSheet } from "react-native";
import Svg, { Circle, G, Path } from "react-native-svg";

// The bell with a small coloured dot at its shoulder, drawn to an image
// for iOS's own tab bar, which draws a tab's icon in one tint and so
// can't colour a dot apart from its bell: an image in its own colours is
// the way round that (app/s/[id]/(tabs)/_layout.ios.tsx). The bell is
// the tab bar's on Android (Icons.tsx BellIcon), filled for the tab
// that is open, as the system fills its own. It is wider than the bell
// by the dot's room on both sides, so the bell stays in the middle of
// its tab.
// Drawn out of sight. The image is taken from the drawing's native
// view, which isn't there until it has been laid out: asked for sooner,
// nothing comes back. Nor has that view taken a changed colour yet when
// the change is first rendered, so a bell in other colours is another
// drawing (its user keys it by them), and each image says which colours
// it was drawn in.
const BELL = 24;
const ROOM = 7;
const WIDTH = BELL + 2 * ROOM;
const HEIGHT = BELL + 2;
const DOT_RADIUS = 3.5;

export type DottedBell = { image: ImageURISource; color: string; dot: string };

type Props = {
  color: string;
  dot: string;
  filled: boolean;
  onImage: (bell: DottedBell) => void;
};

export default function DottedBellImage({ color, dot, filled, onImage }: Props) {
  const svg = useRef<Svg>(null);
  const [laidOut, setLaidOut] = useState(false);

  useEffect(() => {
    if (!laidOut) return;
    svg.current?.toDataURL(
      (base64) => {
        onImage({
          image: {
            uri: `data:image/png;base64,${base64}`,
            width: WIDTH,
            height: HEIGHT,
            scale: PixelRatio.get(),
          },
          color,
          dot,
        });
      },
      { width: WIDTH, height: HEIGHT },
    );
  }, [laidOut, color, dot, filled, onImage]);

  return (
    <Svg
      ref={svg}
      width={WIDTH}
      height={HEIGHT}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      style={styles.hidden}
      onLayout={() => setLaidOut(true)}
      pointerEvents="none"
    >
      <G
        x={ROOM}
        y={2}
        fill={filled ? color : "none"}
        stroke={color}
        strokeWidth={2.1}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <Path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
        <Path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" fill="none" />
      </G>
      <Circle cx={ROOM + 22.5} cy={DOT_RADIUS + 0.5} r={DOT_RADIUS} fill={dot} />
    </Svg>
  );
}

const styles = StyleSheet.create({
  hidden: { position: "absolute", left: -1000 },
});
