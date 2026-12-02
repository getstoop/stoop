import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { BellIcon, LinkIcon, MutedIcon, SearchIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import ChannelAbout from "../Spaces/ChannelAbout";
import { channelTopic } from "../Spaces/channelMenuRules";
import type { HeaderMute, HeaderSearch } from "./headerActions";
import TitleMenuAction from "./TitleMenuAction";
import { muteWords } from "./titleMenuRules";

// What the channel's title menu holds under its title (TitleMenu): the
// channel's topic, where it has one, in two lines at most, and a row of
// equal buttons (TitleMenuAction). Mute is the header's bell, waiting
// and held as it is;
// Search is the header's, and closes the menu; Copy link puts the
// channel's link on the clipboard, as its row's menu on the Spaces tab
// does, closes the menu, and says so (onCopyFailed) when the clipboard
// refuses. A tap on the topic opens it in full (ChannelAbout) over the
// menu, which is still open when the sheet has gone.
export default function ChannelTitleMenu({
  channel,
  mute,
  search,
  link,
  onCopyFailed,
  close,
}: {
  channel: Channel;
  mute: HeaderMute;
  // None where there is no space to search.
  search?: HeaderSearch;
  // The channel's link.
  link: string;
  onCopyFailed: () => void;
  close: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const topic = channelTopic(channel);
  const [about, setAbout] = useState(false);
  const muteOff = mute.pending || mute.held;
  const copyLink = () => {
    close();
    Clipboard.setStringAsync(link).then(
      () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}),
      onCopyFailed,
    );
  };

  return (
    <View style={styles.more}>
      {topic !== "" && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={topic}
          accessibilityHint="Opens About this channel"
          onPress={() => setAbout(true)}
          style={({ pressed }) => pressed && styles.down}
          testID="title-menu-topic"
        >
          <Text style={styles.topic} numberOfLines={2}>
            {topic}
          </Text>
        </Pressable>
      )}
      <View style={styles.buttons}>
        <TitleMenuAction
          words={muteWords(mute)}
          label={mute.label}
          icon={mute.muted ? <MutedIcon color={theme.text} size={18} /> : <BellIcon color={theme.text} size={18} />}
          selected={mute.muted}
          disabled={muteOff}
          busy={mute.pending}
          onPress={mute.onPress}
        />
        {search && (
          <TitleMenuAction
            words="Search"
            icon={<SearchIcon color={theme.text} size={18} />}
            onPress={() => {
              close();
              search.onPress();
            }}
          />
        )}
        <TitleMenuAction
          words="Copy link"
          icon={<LinkIcon color={theme.text} size={18} />}
          onPress={copyLink}
        />
      </View>
      {about && <ChannelAbout channel={channel} topic={topic} onClose={() => setAbout(false)} />}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    more: {
      gap: 12,
      paddingTop: 8,
      paddingHorizontal: 12,
      paddingBottom: 12,
    },
    topic: {
      paddingHorizontal: 4,
      color: theme.text,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingUi,
    },
    buttons: {
      flexDirection: "row",
      gap: 8,
    },
    down: {
      opacity: 0.6,
    },
  });
}
