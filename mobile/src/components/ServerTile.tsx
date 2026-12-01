import { Image } from "expo-image";
import { useState, useSyncExternalStore } from "react";
import { StyleSheet, Text, View } from "react-native";
import { iconAttempt, subscribeIconRetries } from "../api/iconRetries";
import { serverIconSource } from "../api/identity";
import { type Theme, tokens, useTheme } from "../theme";
import { tileFace, tileLetter } from "./serverTileFace";

// A server's tile, a rounded square: its icon, or the first letter of
// its name when it has none, while the icon loads, and when it won't
// load (serverTileFace.ts). The icon needs no session (api/identity
// serverIconSource), so the tile draws the same before sign-in and
// after; expo-image keeps it, as it keeps avatars. An icon that wouldn't
// load is asked for again when the server is next in reach
// (api/iconRetries). Dimmed for a server signed out of. Hidden from
// screen readers: the name beside it says the same.
export default function ServerTile({
  name,
  origin,
  iconFileId,
  size = 28,
  dim,
}: {
  name: string;
  origin: string;
  iconFileId?: string;
  size?: number;
  dim?: boolean;
}) {
  const styles = makeStyles(useTheme(), size);
  const source = serverIconSource(origin, iconFileId);
  const attempt = useSyncExternalStore(subscribeIconRetries, () => iconAttempt(origin));
  const [drawn, setDrawn] = useState("");
  // The icon that wouldn't load, and the retry count it failed at.
  const [failed, setFailed] = useState({ id: "", attempt: 0 });
  const face = tileFace(source ? iconFileId : "", drawn, failed.attempt === attempt ? failed.id : "");
  return (
    <View
      style={[styles.tile, face !== "icon" && styles.lettered, dim && styles.dim]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {face !== "icon" && <Text style={styles.letter}>{tileLetter(name)}</Text>}
      {source && iconFileId && face !== "letter" && (
        <Image
          // A new icon gets a view of its own: one reused would go on
          // showing the last icon over the letter while the new one loads.
          key={iconFileId}
          source={source}
          style={StyleSheet.absoluteFill}
          onLoad={() => setDrawn(iconFileId)}
          onError={() => setFailed({ id: iconFileId, attempt })}
        />
      )}
    </View>
  );
}

// The sizes a tile is drawn at: 24 in the sign-in header's pill, 28 on
// the server chip and in a settings row, 32 on the call bar, 40 in the
// servers sheet, 48 on Add a server's card, 72 over the sign-in options.
function radius(size: number): number {
  if (size < 28) return tokens.radius;
  if (size < 48) return tokens.radiusMd;
  if (size < 72) return tokens.radiusLg;
  return tokens.radiusXl;
}

function letterSize(size: number): number {
  if (size < 28) return tokens.textSm;
  if (size < 40) return tokens.textUi;
  if (size < 48) return tokens.textLg;
  if (size < 72) return tokens.textXl;
  return tokens.textDisplay;
}

function makeStyles(theme: Theme, size: number) {
  return StyleSheet.create({
    tile: {
      width: size,
      height: size,
      borderRadius: radius(size),
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    // The letter's ground, which an icon with clear parts doesn't sit on.
    lettered: {
      backgroundColor: theme.accentSoft,
    },
    dim: {
      opacity: tokens.disabled,
    },
    letter: {
      color: theme.accent,
      fontSize: letterSize(size),
      fontWeight: "700",
    },
  });
}
