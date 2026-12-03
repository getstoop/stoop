import { ScrollView, StyleSheet, Text, useWindowDimensions } from "react-native";
import { type Picture, pictureOf } from "../../call/video";
import { type Theme, tokens, useTheme } from "../../theme";
import { shareBehindTile, shareOnTop } from "./shareRules";
import Spotlight from "./Spotlight";
import { type StagePerson, stageLayout } from "./stageRules";
import Tile from "./Tile";

const SIDE = 16;
const GAP = 12;

// The Stage: a tile for everyone in the room, one or two stacked full
// width, more in two columns (stageRules), scrolling under the floating
// header and the foot, which `top` and `bottom` clear, with a ring on
// whoever is speaking and, in the call, the camera's picture in the
// tile of anyone whose camera is on, this phone's own included, which
// has the button that switches cameras. A screen someone shares goes on
// top, over the tiles and as wide as the Stage, and scrolls with them
// (Spotlight): the newest when there are two, and the other is opened
// from its owner's tile (shareRules). An empty room
// says so; while the roster isn't known (the socket not connected)
// there is nothing to say.
export default function Stage({
  people,
  speaking,
  pictures,
  onWatch,
  onFlipCamera,
  origin,
  token,
  top,
  bottom,
}: {
  people: StagePerson[] | undefined;
  // The user IDs of whoever is speaking, known only while in the call.
  speaking: string[];
  // The call's pictures to draw now: none outside the call, or while
  // the Stage is not the screen in front.
  pictures: Picture[];
  // Shows someone's shared screen full screen.
  onWatch: (userId: string) => void;
  // Switches this phone's own camera between front and back.
  onFlipCamera: () => void;
  origin: string;
  token: string;
  top: number;
  bottom: number;
}) {
  const styles = makeStyles(useTheme());
  const { width } = useWindowDimensions();
  const { columns, size } = stageLayout(people?.length ?? 0);
  const tileWidth = Math.floor((width - 2 * SIDE - (columns - 1) * GAP) / columns);
  const share = shareOnTop(pictures);
  // Someone the room's people don't have yet is "Someone", as on a tile.
  const nameOf = (userId: string) => people?.find((person) => person.userId === userId)?.name ?? "Someone";
  return (
    <ScrollView
      style={styles.stage}
      contentContainerStyle={[styles.tiles, { paddingTop: top + GAP, paddingBottom: bottom + SIDE }]}
      // The padding above is the whole inset: the system adds none.
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustsScrollIndicatorInsets={false}
      scrollIndicatorInsets={{ top, bottom }}
    >
      {people?.length === 0 && <Text style={styles.empty}>Nobody's here yet</Text>}
      {share && (
        <Spotlight
          share={share}
          name={nameOf(share.userId)}
          width={width - 2 * SIDE}
          onOpen={() => onWatch(share.userId)}
        />
      )}
      {people?.map((person) => {
        const camera = pictureOf(pictures, person.userId, "camera");
        return (
          <Tile
            key={person.userId}
            person={person}
            speaking={speaking.includes(person.userId)}
            camera={camera}
            onFlip={camera?.own ? onFlipCamera : undefined}
            onOpenShare={shareBehindTile(pictures, person.userId) ? () => onWatch(person.userId) : undefined}
            size={size}
            width={tileWidth}
            origin={origin}
            token={token}
          />
        );
      })}
    </ScrollView>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    stage: {
      flex: 1,
    },
    tiles: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: GAP,
      paddingHorizontal: SIDE,
    },
    empty: {
      width: "100%",
      marginTop: 120,
      textAlign: "center",
      color: theme.textMuted,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingBody,
    },
  });
}
