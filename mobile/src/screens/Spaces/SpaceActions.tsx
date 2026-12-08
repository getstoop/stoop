import { badgeCount } from "@stoop/core/unreads";
import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { errorText } from "../../api/errors";
import { sessionToken } from "../../api/servers";
import { spaceLink } from "../../api/shareLinks";
import { setSpaceMuted } from "../../api/spaces";
import { BellIcon, CheckIcon, EventIcon, FlagIcon, LinkIcon, MutedIcon, PersonAddIcon } from "../../components/Icons";
import type { SavedServer } from "../../servers";
import { type Theme, tokens, useTheme } from "../../theme";
import { useLiveGoing } from "./useLiveGoing";
import { eventsLabel, reportsLabel, type SpaceAction, spaceActions } from "./spaceActionRules";

// As long as Copy link's check stays up, as web's.
const COPIED_MS = 900;

// The row of equal buttons under the space's name, as web's in the
// space's sidebar header (web's SpaceActions): Invite people, Copy
// link, Mute space, Events and Reports, each shown to those permitted it
// (./spaceActionRules.ts). Copy link shows a green check for a moment.
// Mute is a toggle, tinted danger while the space is muted: the mute is
// the rail's list's (`space.muted`), so the button changes once the
// server has answered and that list has reloaded, and a refusal is
// said. Events opens the space's events (screens/Events), with how many
// happening now the reader is going to on its corner (useLiveGoing, held
// here so only this row draws again as the count changes; `reload` is
// the pane's signal to ask again, on a pull and on coming back). Reports opens the space's open reports (screens/Reports),
// how many on its corner, the count the rail's list's too. Invite
// people does nothing yet: mobile has no way to make an invite.
export default function SpaceActions({
  server,
  space,
  reload,
  onReloadSpaces,
  onEvents,
  onReports,
  say,
}: {
  server: SavedServer;
  // The space as the rail's list has it.
  space: Space;
  // Changes when the pane asks for the events' count again.
  reload: number;
  onReloadSpaces: () => Promise<void>;
  onEvents: () => void;
  onReports: () => void;
  // Says a refusal (the pane's, which waits for a sheet to go).
  say: (title: string, body?: string) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const liveGoing = useLiveGoing(server, space.id, reload);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(id);
  }, [copied]);

  // An answer can come after the pane has gone.
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);

  const copyLink = () => {
    Clipboard.setStringAsync(spaceLink(server.origin, space.id)).then(
      () => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        if (!left.current) setCopied(true);
      },
      () => say("Couldn't copy the link"),
    );
  };

  // One request at a time: a second press before the list has reloaded
  // would ask for the same change again.
  const muting = useRef(false);
  const toggleMute = async () => {
    if (muting.current) return;
    muting.current = true;
    const muted = !space.muted;
    try {
      const token = await sessionToken(server.id);
      if (!token) throw new Error("Not signed in");
      await setSpaceMuted(server.origin, token, space.id, muted);
      if (!left.current) await onReloadSpaces();
    } catch (err) {
      if (!left.current) say(muted ? "Couldn't mute the space" : "Couldn't unmute the space", errorText(err));
    } finally {
      muting.current = false;
    }
  };

  const open = space.openReportCount;
  const buttons: Record<SpaceAction, ReactNode> = {
    invite: (
      <Pressable
        key="invite"
        accessibilityRole="button"
        accessibilityLabel="Invite people"
        testID="space-invite"
        style={({ pressed }) => [styles.button, pressed && styles.pressed]}
      >
        <PersonAddIcon color={theme.textMuted} size={20} />
      </Pressable>
    ),
    copyLink: (
      <Pressable
        key="copyLink"
        accessibilityRole="button"
        accessibilityLabel={copied ? "Link copied" : "Copy link"}
        testID="space-copy-link"
        onPress={copyLink}
        style={({ pressed }) => [styles.button, pressed && styles.pressed]}
      >
        {copied ? <CheckIcon color={theme.ok} size={20} /> : <LinkIcon color={theme.textMuted} size={20} />}
      </Pressable>
    ),
    mute: (
      <Pressable
        key="mute"
        accessibilityRole="button"
        accessibilityLabel={space.muted ? "Unmute space" : "Mute space"}
        testID="space-mute"
        onPress={toggleMute}
        style={({ pressed }) => [styles.button, space.muted && styles.muted, pressed && styles.pressed]}
      >
        {space.muted ? (
          <MutedIcon color={theme.danger} size={20} />
        ) : (
          <BellIcon color={theme.textMuted} size={20} />
        )}
      </Pressable>
    ),
    events: (
      <Pressable
        key="events"
        accessibilityRole="button"
        accessibilityLabel={eventsLabel(liveGoing)}
        testID="space-events"
        onPress={onEvents}
        style={({ pressed }) => [styles.button, pressed && styles.pressed]}
      >
        <EventIcon color={theme.textMuted} size={20} />
        {liveGoing > 0 && (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{badgeCount(liveGoing)}</Text>
          </View>
        )}
      </Pressable>
    ),
    reports: (
      <Pressable
        key="reports"
        accessibilityRole="button"
        accessibilityLabel={reportsLabel(open)}
        testID="space-reports"
        onPress={onReports}
        style={({ pressed }) => [styles.button, pressed && styles.pressed]}
      >
        <FlagIcon color={theme.textMuted} size={20} />
        {open > 0 && (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{badgeCount(open)}</Text>
          </View>
        )}
      </Pressable>
    ),
  };

  return <View style={styles.row}>{spaceActions(space).map((action) => buttons[action])}</View>;
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    // The header's 20 at the sides.
    row: {
      flexDirection: "row",
      gap: 8,
      paddingTop: 4,
      paddingHorizontal: 20,
      paddingBottom: 12,
    },
    button: {
      flex: 1,
      height: 44,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: tokens.radiusMd,
      alignItems: "center",
      justifyContent: "center",
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    // The one red on the pane: it explains the dimmed rows below it.
    muted: {
      borderColor: theme.dangerSoft,
      backgroundColor: theme.dangerSoft,
    },
    // A count on a button's corner: open reports, or the events happening
    // now that the reader is going to.
    badge: {
      position: "absolute",
      top: -7,
      right: -7,
      minWidth: 20,
      height: 20,
      paddingHorizontal: 6,
      borderRadius: tokens.radiusPill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.accent,
    },
    badgeText: {
      color: theme.onAccent,
      fontSize: tokens.textSm,
      fontWeight: "700",
    },
  });
}
