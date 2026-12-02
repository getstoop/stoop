import type { Member } from "@stoop/gen/stoop/chat/v1/member_pb";
import { useIsFocused } from "expo-router";
import { type ReactNode, useCallback, useMemo } from "react";
import { SectionList, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { presenceOf } from "../../realtime/presence";
import { usePresenceRoster } from "../../realtime/RealtimeProvider";
import type { SavedServer } from "../../servers";
import { type Theme, tokens, useTheme } from "../../theme";
import ChannelOutcome from "../Channel/ChannelOutcome";
import EdgeFade from "../Channel/EdgeFade";
import ScreenHeader, { useHeaderClearance } from "../Channel/ScreenHeader";
import { useChannelLog } from "../Channel/useChannelLog";
import MemberRow from "./MemberRow";
import { type MemberSection, memberSections, membersView } from "./memberRules";
import MembersSkeleton from "./MembersSkeleton";
import MembersTitle from "./MembersTitle";
import { useMembers } from "./useMembers";

// Who is in a space channel, pushed over the channel from its title
// menu: the space's members for a public channel, the channel's own
// people for a private one (api/members), in web's groups under small
// headings with their counts (memberRules memberSections). The thread's
// floating header, with a plain title and nothing at the right, over
// the list. Who is online is read from the socket's roster, so a row
// changes its dot and its group as people come and go with nothing
// asked of the server again; the list itself is kept current by
// useMembers. A row takes no touch. This screen holds the channel's log
// too, for its name, the session and its own loss (useChannelLog).
// While the list loads its skeleton stands in; the sign-in ended, the
// channel gone and the server out of reach are said as the channel says
// them. A notification tapped for this channel while the list is in
// front goes back to the channel under it (notifications/open placeOf).
export default function Members({
  server,
  spaceId,
  channelId,
}: {
  server: SavedServer;
  spaceId: string;
  channelId: string;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderClearance();
  const focused = useIsFocused();
  const { state, engine } = useChannelLog(server, spaceId, channelId);
  const { header, outcome, token } = state;
  const { load, retry } = useMembers(
    server,
    outcome ? "" : token,
    spaceId,
    channelId,
    header?.channel.private,
    focused,
  );
  const roster = usePresenceRoster(server.id);
  const view = membersView(outcome, !!header, load);
  const sections = useMemo(() => memberSections(load.members ?? [], roster), [load.members, roster]);
  const myUserId = header?.myUserId ?? "";
  const { origin } = server;
  const renderItem = useCallback(
    ({ item }: { item: Member }) => (
      <MemberRow
        member={item}
        self={item.userId === myUserId}
        presence={presenceOf(roster, item.userId)}
        origin={origin}
        token={token}
      />
    ),
    [myUserId, roster, origin, token],
  );

  let body: ReactNode;
  if (view === "loading") {
    body = (
      <View style={{ paddingTop: headerHeight }}>
        <MembersSkeleton />
      </View>
    );
  } else if (view === "list") {
    body = (
      <SectionList
        sections={sections}
        keyExtractor={memberKey}
        renderItem={renderItem}
        renderSectionHeader={renderHeading}
        // The headings scroll away under the floating header with their rows.
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{ paddingTop: headerHeight, paddingBottom: insets.bottom + 16 }}
        testID="members-list"
      />
    );
  } else {
    body = (
      <ChannelOutcome
        outcome={view}
        server={server}
        spaceId={spaceId}
        onRetry={() => {
          if (outcome) engine.retry();
          retry();
        }}
      />
    );
  }

  return (
    <View style={styles.screen}>
      {body}
      <EdgeFade edge="top" height={insets.top + 20} />
      <ScreenHeader title={<MembersTitle channel={header?.channel} />} />
    </View>
  );
}

function memberKey(member: Member) {
  return member.userId;
}

function renderHeading({ section }: { section: MemberSection }) {
  return <Heading title={section.title} />;
}

// A group's heading: its label and count, in the small capitals of a
// section's title.
function Heading({ title }: { title: string }) {
  const styles = makeStyles(useTheme());
  return (
    <Text style={styles.heading} accessibilityRole="header">
      {title}
    </Text>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.surface,
    },
    heading: {
      paddingHorizontal: 16,
      paddingTop: 14,
      paddingBottom: 6,
      color: theme.textMuted,
      fontSize: tokens.textXs,
      fontWeight: "600",
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
  });
}
