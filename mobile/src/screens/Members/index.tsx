import { dmMembers } from "@stoop/core/dms";
import type { Member } from "@stoop/gen/stoop/chat/v1/member_pb";
import { useIsFocused, useRouter } from "expo-router";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { SectionList, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePushOnce } from "../../hooks/usePushOnce";
import { presenceOf } from "../../realtime/presence";
import { usePresenceRoster } from "../../realtime/RealtimeProvider";
import type { SavedServer } from "../../servers";
import { type Theme, useTheme } from "../../theme";
import ChannelOutcome from "../Channel/ChannelOutcome";
import EdgeFade from "../Channel/EdgeFade";
import { profileRoute } from "../Channel/routes";
import ScreenHeader, { useHeaderClearance } from "../Channel/ScreenHeader";
import { useChannelLog } from "../Channel/useChannelLog";
import GroupHeading from "./GroupHeading";
import MemberRow from "./MemberRow";
import { type MemberSection, memberSections, membersView, shownRoster } from "./memberRules";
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
// asked of the server again, and while the socket has no roster to give
// (back from the background, dropped) the last one it gave stays
// (memberRules shownRoster); the list itself is kept current by
// useMembers. A tap on a row pushes the person's profile. This screen holds the channel's log
// too, for its name, the session and its own loss (useChannelLog).
// While the list loads its skeleton stands in; the sign-in ended, the
// channel gone and the server out of reach are said as the channel says
// them. A notification tapped for this channel while the list is in
// front goes back to the channel under it (notifications/open placeOf).
//
// With no space (an empty spaceId, its route under /dm) it is a group
// conversation's people, from the conversation as its screen holds it:
// who is in one never changes, and a new name or face shows when the
// conversation is next loaded.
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
  const dm = header?.dm;
  const { load: asked, retry } = useMembers(
    server,
    outcome || !spaceId ? "" : token,
    spaceId,
    channelId,
    header?.channel.private,
    focused,
  );
  const load = useMemo(() => (dm ? { members: dmMembers(dm), failure: null } : asked), [dm, asked]);
  const live = usePresenceRoster(server.id);
  // The last roster the socket gave, for while it has none.
  const [held, setHeld] = useState(live);
  if (live && live !== held) setHeld(live);
  const roster = shownRoster(live, held);
  const view = membersView(outcome, !!header, load);
  const sections = useMemo(() => memberSections(load.members ?? [], roster), [load.members, roster]);
  const myUserId = header?.myUserId ?? "";
  const { origin } = server;
  const router = useRouter();
  const pushOnce = usePushOnce();
  const openProfile = useCallback(
    (userId: string) =>
      pushOnce(() => router.push(profileRoute(server.id, userId, spaceId ? undefined : channelId, !spaceId))),
    [pushOnce, router, server.id, spaceId, channelId],
  );
  const renderItem = useCallback(
    ({ item }: { item: Member }) => (
      <MemberRow
        member={item}
        self={item.userId === myUserId}
        presence={presenceOf(roster, item.userId)}
        origin={origin}
        token={token}
        onPress={openProfile}
      />
    ),
    [myUserId, roster, origin, token, openProfile],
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
      <ScreenHeader title={<MembersTitle channel={header?.channel} dm={dm} conversation={!spaceId} />} />
    </View>
  );
}

function memberKey(member: Member) {
  return member.userId;
}

function renderHeading({ section }: { section: MemberSection }) {
  return <GroupHeading title={section.title} />;
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.surface,
    },
  });
}
