import { timestampDate } from "@bufbuild/protobuf/wkt";
import { isBot } from "@stoop/core/identity";
import type { PublicProfile } from "@stoop/gen/stoop/auth/v1/auth_pb";
import { StyleSheet, Text, View } from "react-native";
import Avatar from "../../components/Avatar";
import Badge from "../../components/Badge";
import { BotIcon } from "../../components/Icons";
import PresenceDot from "../../components/PresenceDot";
import { usePresence } from "../../realtime/RealtimeProvider";
import { type Theme, tokens, useTheme } from "../../theme";
import LocalTime from "./LocalTime";
import { lastActiveWords, presenceWords } from "./profileRules";

// Who they are: their face, name, handle and pronouns, and for a person
// whether they are around (or, offline, when they last used the app) and
// what time it is for them.
export default function ProfileHeader({
  profile,
  serverAdmin,
  serverId,
  origin,
  token,
}: {
  profile: PublicProfile;
  serverAdmin: boolean;
  serverId: string;
  origin: string;
  token: string;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const bot = isBot(profile.kind);
  const present = !bot && !profile.deleted;
  const presence = usePresence(serverId, present ? profile.id : undefined);
  const name = profile.displayName || profile.username;
  const lastActive = presence && !presence.online && profile.lastActiveAt;
  return (
    <View style={styles.header}>
      <Avatar
        name={name}
        fileId={profile.avatarFileId}
        origin={origin}
        token={token}
        size={96}
        label={`${name}'s avatar`}
      />
      <View style={styles.lines}>
        <Text style={styles.name} accessibilityRole="header">
          {name}
        </Text>
        <Text style={styles.line}>{[`@${profile.username}`, profile.pronouns].filter(Boolean).join(" · ")}</Text>
        {profile.deleted && <Text style={styles.line}>Deleted account</Text>}
        {bot && !profile.deleted && (
          <View style={styles.row}>
            <BotIcon color={theme.textMuted} size={14} />
            <Text style={styles.line}>Bot</Text>
          </View>
        )}
        {presence && (
          <View style={styles.row}>
            <View style={styles.dot}>
              <PresenceDot presence={presence} cutout={theme.surface} />
            </View>
            <Text style={styles.line}>
              {lastActive ? lastActiveWords(timestampDate(lastActive), new Date()) : presenceWords(presence)}
            </Text>
          </View>
        )}
        {present && <LocalTime timeZone={profile.timeZone} />}
        {serverAdmin && <Badge words="server admin" />}
      </View>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 16,
    },
    lines: {
      flex: 1,
      minWidth: 0,
      gap: 4,
      alignItems: "flex-start",
    },
    name: {
      color: theme.text,
      fontSize: tokens.textXl,
      lineHeight: tokens.textXl * tokens.leadingTight,
      fontWeight: "700",
    },
    line: {
      flexShrink: 1,
      color: theme.textMuted,
      fontSize: tokens.textBody,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    // The dot stands out of its corner by its rim, which is the screen's
    // own colour: what shows is 8 points, centred here.
    dot: {
      width: 8,
      height: 8,
      marginHorizontal: 3,
    },
  });
}
