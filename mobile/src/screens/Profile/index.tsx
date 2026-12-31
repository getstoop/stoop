import { isBot } from "@stoop/core/identity";
import { canReportUser } from "@stoop/core/userReports";
import { useIsFocused } from "expo-router";
import { type ReactNode, useEffect, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { hostOf } from "../../api/probe";
import { useSignInAgain } from "../../hooks/useSignInAgain";
import type { SavedServer } from "../../servers";
import { type Theme, useTheme } from "../../theme";
import EdgeFade from "../Channel/EdgeFade";
import ScreenHeader, { useHeaderClearance } from "../Channel/ScreenHeader";
import Unavailable from "../Channel/Unavailable";
import Bio from "./Bio";
import BotNotice from "./BotNotice";
import ProfileActions from "./ProfileActions";
import ProfileHeader from "./ProfileHeader";
import ProfileMenu from "./ProfileMenu";
import ProfileNotice from "./ProfileNotice";
import ProfileReportSheet from "./ProfileReportSheet";
import ProfileSkeleton from "./ProfileSkeleton";
import ProfileTitle from "./ProfileTitle";
import { botView, isServerAdmin, offersMessage } from "./profileRules";
import SharedSpaces from "./SharedSpaces";
import Tenure from "./Tenure";
import { useProfile } from "./useProfile";
import { useProfileActions } from "./useProfileActions";
import { useProfileNotice } from "./useProfileNotice";

// Someone's profile, web's profile page as a screen: pushed from a
// conversation's title menu or a row of the Members screen (a group's
// people too). The
// reader's own has Edit profile and Your notes in Message's place. An
// account its owner deleted keeps its name and nothing to do.
export default function Profile({
  server,
  userId,
  dmId,
  overPeople,
}: {
  server: SavedServer;
  userId: string;
  dmId?: string;
  overPeople: boolean;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderClearance();
  const focused = useIsFocused();
  const signInAgain = useSignInAgain(server.origin);
  const { state, spaces, bot: botAccess, blocked, retry } = useProfile(server, userId, focused);
  const { person, failure } = state;
  const profile = person?.profile;
  const token = person?.token ?? "";
  const self = !!person && person.me.id === person.profile.id;
  const actions = useProfileActions({ server, token, profile, self, dmId, overPeople, focused });
  const [menuOpen, setMenuOpen] = useState(false);
  const { notice, show } = useProfileNotice();
  // A reload that leaves no profile takes the menu (and a report sheet in
  // it) away without its onClose.
  useEffect(() => {
    if (!profile) setMenuOpen(false);
  }, [profile]);

  let body: ReactNode;
  if (failure === "ended") {
    body = (
      <Unavailable
        message={`Your sign-in to ${server.name} has ended. Sign in again to carry on.`}
        action={{ label: "Sign in again", onPress: signInAgain }}
      />
    );
  } else if (failure === "gone") {
    body = <Unavailable message="This profile isn't available." />;
  } else if (failure) {
    body = (
      <Unavailable
        message={`Couldn't reach ${hostOf(server.origin)}.`}
        action={{ label: "Try again", onPress: retry }}
      />
    );
  } else if (!person || !profile) {
    body = (
      <View style={{ paddingTop: headerHeight }}>
        <ProfileSkeleton />
      </View>
    );
  } else {
    const bot = isBot(profile.kind);
    const view = botView(botAccess, profile.displayName || profile.username, spaces);
    body = (
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: headerHeight + 12, paddingBottom: insets.bottom + 24 }]}
        scrollIndicatorInsets={{ top: headerHeight - insets.top }}
        testID="profile"
      >
        {view.notice !== "" && <BotNotice words={view.notice} warn={view.state === "stopped"} />}
        <ProfileHeader
          profile={profile}
          serverAdmin={isServerAdmin(person, spaces)}
          serverId={server.id}
          origin={server.origin}
          token={token}
        />
        {!profile.deleted && (
          <ProfileActions
            name={profile.displayName || profile.username}
            self={self}
            message={offersMessage(profile, self)}
            busy={actions.busy}
            onMessage={actions.message}
            onEdit={actions.edit}
            onMore={() => setMenuOpen(true)}
          />
        )}
        {profile.bio !== "" && <Bio bio={profile.bio} onLinkFailed={() => show({ text: "Couldn't open the link" })} />}
        <Tenure createdAt={profile.createdAt} bot={bot} by={view.by} />
        {!profile.deleted && (
          <SharedSpaces
            heading={self ? "Your spaces" : "Spaces you share"}
            rows={spaces}
            origin={server.origin}
            token={token}
            access={view.spaces}
          />
        )}
      </ScrollView>
    );
  }

  return (
    <View style={styles.screen}>
      {body}
      <EdgeFade edge="top" height={insets.top + 20} />
      <ScreenHeader title={<ProfileTitle />} />
      {menuOpen && profile && (
        <ProfileMenu
          blocked={self ? undefined : blocked}
          report={
            profile && canReportUser(profile, person?.me)
              ? {
                  server,
                  token,
                  profile,
                  name: actions.name,
                  block: () => actions.blockNow({ linger: true }),
                  onSent: (text) => show({ text, done: true }),
                  onLateFailure: (text) => show({ text }),
                }
              : undefined
          }
          onCopyMention={actions.copyMention}
          onBlock={actions.block}
          onUnblock={actions.unblock}
          onClose={() => setMenuOpen(false)}
        />
      )}
      {notice && <ProfileNotice notice={notice} />}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.surface,
    },
    content: {
      gap: 20,
      paddingHorizontal: 16,
    },
  });
}
