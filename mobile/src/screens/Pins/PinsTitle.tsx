import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { StyleSheet, Text, View } from "react-native";
import { LockIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import TitlePill, { TITLE_LINE, TITLE_SCALE } from "../Channel/TitlePill";

// The Pinned messages screen's title, in the channel's pill: "Pinned
// messages", and under it the channel once it is known, with a lock
// for a private one, as the thread's title has it.
export default function PinsTitle({ channel }: { channel?: Channel }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  return (
    <TitlePill label={channel ? `Pinned messages, ${channel.name}` : "Pinned messages"}>
      <Text style={styles.name} maxFontSizeMultiplier={TITLE_SCALE} numberOfLines={1}>
        Pinned messages
      </Text>
      {channel && (
        <View style={styles.line}>
          {channel.private && <LockIcon color={theme.textMuted} size={12} />}
          <Text style={styles.about} maxFontSizeMultiplier={TITLE_SCALE} numberOfLines={1}>
            {channel.private ? "" : "#"}
            {channel.name}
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
