import { Pressable, StyleSheet, Text, View } from "react-native";
import CallPicture from "../../call/CallPicture";
import type { Picture } from "../../call/video";
import Avatar from "../../components/Avatar";
import { MicOffIcon, ScreenIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import FlipButton from "./FlipButton";
import { ON_VIDEO } from "./onVideo";
import { type StagePerson, type TileSize, tileLabel } from "./stageRules";

// How tall a tile is, and its avatar, at each size.
const SIZES: Record<TileSize, { height: number; avatar: number }> = {
  tall: { height: 250, avatar: 112 },
  regular: { height: 200, avatar: 84 },
  small: { height: 150, avatar: 64 },
};

// The speaking ring's width.
const RING = 3;

// How far the name grows with the system's text size: past this it
// would reach the avatar on the smallest tile.
const NAME_SCALE = 1.5;

// One person on the Stage: their avatar in the middle of the tile and
// their name on a small plate in its lower left corner, as web's tile
// (web/src/styles/voice-stage.css .tile-name), with a muted microphone
// beside it for someone who has muted theirs. Read out as one thing. Whoever
// is speaking wears a ring around the whole tile, which only the call
// itself knows: nobody does until this phone is in it.
//
// Someone whose camera is on is their camera's picture instead of their
// avatar, filling the tile, with the plate and the ring over it as they
// are over an avatar. That too is the call's to know (`camera`). This
// phone's own camera is in its own tile the same way, drawn as a mirror
// would show it while it is the front one (CallPicture), with a round
// button over its top right corner that switches cameras (`onFlip`).
//
// A tile is pressed only while its person shares a screen that is not
// the one on top of the Stage (`onOpenShare`): the press shows that
// share full screen, and a small screen on the plate says it is there.
export default function Tile({
  person,
  speaking,
  camera,
  onFlip,
  onOpenShare,
  size,
  width,
  origin,
  token,
}: {
  person: StagePerson;
  speaking: boolean;
  // Their camera's picture, while it is on and this phone is in the call.
  camera: Picture | undefined;
  // Switches cameras: given for this phone's own tile while its camera
  // is on.
  onFlip?: () => void;
  // Shows their shared screen full screen, when the Stage isn't
  // drawing it.
  onOpenShare?: () => void;
  size: TileSize;
  width: number;
  origin: string;
  token: string;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const { height, avatar } = SIZES[size];
  const inside = (
    <>
      {camera ? (
        <CallPicture picture={camera} style={styles.picture} />
      ) : (
        <Avatar name={person.name} fileId={person.avatarFileId} origin={origin} token={token} size={avatar} />
      )}
      {/* The row bounds the plate, which is only as wide as its name. */}
      <View style={styles.name}>
        <View style={styles.plate}>
          <Text style={styles.words} maxFontSizeMultiplier={NAME_SCALE} numberOfLines={1}>
            {person.name}
          </Text>
          {person.muted && <MicOffIcon color={ON_VIDEO.danger} size={14} />}
          {onOpenShare && <ScreenIcon color={ON_VIDEO.text} size={14} />}
        </View>
      </View>
      {/* Drawn over the tile's own border, so its coming and going moves nothing. */}
      {speaking && <View style={styles.ring} pointerEvents="none" />}
    </>
  );
  // A button only while there is something to open: a tile that opens
  // nothing is no button to a screen reader, not a disabled one.
  const tile = onOpenShare ? (
    <Pressable
      style={[styles.tile, { width, height }]}
      onPress={onOpenShare}
      accessible
      accessibilityRole="button"
      accessibilityLabel={tileLabel(person, true)}
      accessibilityHint="Opens their screen full screen"
    >
      {inside}
    </Pressable>
  ) : (
    <View style={[styles.tile, { width, height }]} accessible accessibilityLabel={tileLabel(person)}>
      {inside}
    </View>
  );
  if (!onFlip || !camera?.facing) return tile;
  // Beside the tile, not inside it: the tile is read out as one thing,
  // and a button inside that would be out of a screen reader's reach.
  return (
    <View style={{ width, height }}>
      {tile}
      <FlipButton facing={camera.facing} onPress={onFlip} />
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    tile: {
      alignItems: "center",
      justifyContent: "center",
      borderRadius: tokens.radiusLg,
      backgroundColor: theme.panel,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.border,
    },
    // Inside the tile's border, with the corners that leaves.
    picture: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      borderRadius: tokens.radiusLg - StyleSheet.hairlineWidth,
    },
    ring: {
      position: "absolute",
      top: -StyleSheet.hairlineWidth,
      right: -StyleSheet.hairlineWidth,
      bottom: -StyleSheet.hairlineWidth,
      left: -StyleSheet.hairlineWidth,
      borderRadius: tokens.radiusLg,
      borderWidth: RING,
      borderColor: theme.ok,
    },
    name: {
      position: "absolute",
      left: 8,
      right: 8,
      bottom: 8,
      flexDirection: "row",
    },
    plate: {
      flexShrink: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingVertical: 3,
      paddingHorizontal: 8,
      borderRadius: tokens.radius,
      backgroundColor: ON_VIDEO.fill,
    },
    words: {
      flexShrink: 1,
      color: ON_VIDEO.text,
      fontSize: tokens.textUi,
      fontWeight: "600",
    },
  });
}
