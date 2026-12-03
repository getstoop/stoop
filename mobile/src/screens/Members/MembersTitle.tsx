import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { DirectMessage } from "@stoop/gen/stoop/chat/v1/chat_pb";
import { StyleSheet, Text, View } from "react-native";
import { LockIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import TitlePill, { TITLE_LINE, TITLE_SCALE } from "../Channel/TitlePill";

// The Members screen's title, in the channel's pill: "Members", and
// under it the channel once it is known, with a lock for a private
// one, as the Pinned messages screen's title has it. A group
// conversation's is "People", over how many.
export default function MembersTitle({
  channel,
  dm,
  conversation,
}: {
  channel?: Channel;
  dm?: DirectMessage;
  conversation: boolean;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const words = conversation ? "People" : "Members";
  const under = conversation ? (dm ? `${dm.participants.length} people` : "") : (channel?.name ?? "");
  const closed = !conversation && !!channel?.private;
  return (
    <TitlePill label={under ? `${words}, ${under}` : words}>
      <Text style={styles.name} maxFontSizeMultiplier={TITLE_SCALE} numberOfLines={1}>
        {words}
      </Text>
      {under !== "" && (
        <View style={styles.line}>
          {closed && <LockIcon color={theme.textMuted} size={12} />}
          <Text style={styles.about} maxFontSizeMultiplier={TITLE_SCALE} numberOfLines={1}>
            {conversation || closed ? "" : "#"}
            {under}
          </Text>
        </View>
      )}
    </TitlePill>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    line: {
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
    },
    name: {
      ...TITLE_LINE,
      color: theme.text,
      fontSize: 17,
      fontWeight: "700",
    },
    about: {
      ...TITLE_LINE,
      flexShrink: 1,
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
  });
}
