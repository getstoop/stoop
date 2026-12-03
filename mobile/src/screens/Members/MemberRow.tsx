import { isBot } from "@stoop/core/identity";
import { memberName } from "@stoop/core/members";
import type { Member } from "@stoop/gen/stoop/chat/v1/member_pb";
import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Avatar from "../../components/Avatar";
import Badge from "../../components/Badge";
import { BotIcon } from "../../components/Icons";
import PresenceDot from "../../components/PresenceDot";
import type { Presence } from "../../realtime/presence";
import { type Theme, tokens, useTheme } from "../../theme";
import { memberRowLabel, roleBadge } from "./memberRules";

const AVATAR = 36;

// One person in the channel, as web's member row shows them: their face
// with their presence on its corner (none for a bot, which has none),
// their name, "you" after the reader's own, a bot's mark, their handle
// under it, and at the right the role of anyone who is not a plain
// member. A tap opens their profile; a screen reader stops on it once
// and hears its label (memberRules memberRowLabel).
export default memo(function MemberRow({
  member,
  self,
  presence,
  origin,
  token,
  onPress,
}: {
  member: Member;
  self: boolean;
  presence: Presence | undefined;
  origin: string;
  token: string;
  onPress: (userId: string) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const name = memberName(member);
  const bot = isBot(member.kind);
  const role = roleBadge(member);
  return (
    <Pressable
      accessible
      accessibilityRole="button"
      accessibilityLabel={memberRowLabel(member, self, presence)}
      accessibilityHint="Opens their profile"
      onPress={() => onPress(member.userId)}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      testID={`member-${member.username}`}
    >
      <View style={styles.face}>
        <Avatar name={name} fileId={member.avatarFileId} origin={origin} token={token} size={AVATAR} />
        {!bot && <PresenceDot presence={presence} cutout={theme.surface} />}
      </View>
      <View style={styles.main}>
        <View style={styles.byline}>
          <Text style={styles.name} numberOfLines={1}>
            {name}
          </Text>
          {self && <Text style={styles.you}>you</Text>}
          {bot && <BotIcon color={theme.textMuted} size={16} />}
        </View>
        <Text style={styles.handle} numberOfLines={1}>
          @{member.username}
        </Text>
      </View>
      {role !== "" && <Badge words={role} />}
    </Pressable>
  );
});

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 56,
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    face: {
      width: AVATAR,
      height: AVATAR,
    },
    main: {
      flex: 1,
      minWidth: 0,
    },
    byline: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    name: {
      flexShrink: 1,
      color: theme.text,
      fontSize: 16,
      fontWeight: "600",
    },
    you: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    handle: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
  });
}
