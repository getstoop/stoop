import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { BellIcon, LeaveIcon, LinkIcon, MutedIcon, PeopleIcon, SearchIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";
import ChannelAbout from "../Spaces/ChannelAbout";
import { channelTopic } from "../Spaces/channelMenuRules";
import type { HeaderMute, HeaderSearch } from "./headerActions";
import { LEAVE_ACTION } from "./leaveRules";
import PinnedRow from "./PinnedRow";
import TitleMenuAction from "./TitleMenuAction";
import TitleMenuRow from "./TitleMenuRow";
import { membersRowLabel, muteWords } from "./titleMenuRules";

// What the channel's title menu holds under its title (TitleMenu): the
// channel's topic, where it has one, in two lines at most, and a row of
// equal buttons (TitleMenuAction). Mute is the header's bell, waiting
// and held as it is;
// Search is the header's, and closes the menu; Copy link puts the
// channel's link on the clipboard, as its row's menu on the Spaces tab
// does, closes the menu, and says so (onCopyFailed) when the clipboard
// refuses. Under them, in a channel of a space, the Pinned messages row
// (PinnedRow), which closes the menu and opens the channel's pins, and
// under that the Members row, with the count the title shows, which
// closes the menu and opens who is in the channel (screens/Members).
// Last, in a private channel, Leave channel, in the danger colour
// (useLeaveChannel): it asks first, and while the server is asked the
// menu stays open with a spinner on it and the rows take no press; the
// buttons, the topic and the ways to close the menu still do. A tap on
// the topic opens it in full (ChannelAbout) over the menu, which is
// still open when the sheet has gone.
export default function ChannelTitleMenu({
  channel,
  mute,
  search,
  pins,
  members,
  leave,
  link,
  onCopyFailed,
  close,
}: {
  channel: Channel;
  mute: HeaderMute;
  // None where there is no space to search.
  search?: HeaderSearch;
  // What the Pinned messages row asks the server with, and where its
  // press goes; none where there are no pins.
  pins?: { origin: string; token: string; onPress: () => void };
  // The Members row's count, the title's own, and where its press goes;
  // none where there is no space.
  members?: { count: number; onPress: () => void };
  // Leave channel, with whether the server is being asked; its press is
  // handed the way to close the menu, for when the answer comes. None
  // where there is no leaving (leaveRules offersLeave).
  leave?: { busy: boolean; onPress: (close: () => void) => void };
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
      {(pins || members || leave) && (
        // One after the other, with no room between their rules.
        <View>
          {pins && (
            <PinnedRow
              origin={pins.origin}
              token={pins.token}
              channelId={channel.id}
              disabled={leave?.busy}
              onPress={() => {
                close();
                pins.onPress();
              }}
            />
          )}
          {members && (
            <TitleMenuRow
              icon={<PeopleIcon color={theme.textMuted} size={22} />}
              words="Members"
              count={members.count}
              label={membersRowLabel(members.count)}
              disabled={leave?.busy}
              onPress={() => {
                close();
                members.onPress();
              }}
              testID="title-menu-members"
            />
          )}
          {leave && (
            <TitleMenuRow
              icon={<LeaveIcon color={theme.danger} size={22} />}
              words={LEAVE_ACTION}
              label={LEAVE_ACTION}
              danger
              chevron={false}
              busy={leave.busy}
              onPress={() => leave.onPress(close)}
              testID="title-menu-leave"
            />
          )}
        </View>
      )}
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
