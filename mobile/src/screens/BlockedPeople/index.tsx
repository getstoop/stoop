import { Code, ConnectError } from "@connectrpc/connect";
import type { MessageAuthor } from "@stoop/gen/stoop/chat/v1/message_pb";
import { useIsFocused } from "expo-router";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useActivity } from "../../activity/ActivityProvider";
import { useAlerts } from "../../alerts/AlertsProvider";
import { conversationsChanged, unblockPerson } from "../../api/conversations";
import { errorText } from "../../api/errors";
import { hostOf } from "../../api/probe";
import { sessionToken } from "../../api/servers";
import { useBlockedLoadFailure, useBlockedPeople, useBlocks } from "../../blocks/BlocksProvider";
import { useSignInAgain } from "../../hooks/useSignInAgain";
import { useServerEvents } from "../../realtime/RealtimeProvider";
import type { SavedServer } from "../../servers";
import { type Theme, tokens, useTheme } from "../../theme";
import EdgeFade from "../Channel/EdgeFade";
import ScreenHeader, { useHeaderClearance } from "../Channel/ScreenHeader";
import Unavailable from "../Channel/Unavailable";
import BlockedPeopleTitle from "./BlockedPeopleTitle";
import BlockedRow from "./BlockedRow";

// Who the account has blocked on this server, from the You tab: the
// server's held block list (src/blocks) drawn as one card, newest block
// first, each person with an Unblock. The only place a deleted account,
// or someone no member list reaches any more, can be unblocked. The
// list is asked for again each time the screen comes to the front, and
// on a pull.
//
// Unblock asks nothing first, as web's list: the row leaves once the
// server has taken it, and the Messages tab, the badges and the
// activity feed are told as after a profile's Unblock, since the
// conversations with that person are back. One ask per person at a
// time; a refusal is said under their row until the next press. A
// sign-in that has ended, as the socket, the list's load or an Unblock
// says, takes the list's place: nothing on it would work.
export default function BlockedPeople({ server }: { server: SavedServer }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderClearance();
  const focused = useIsFocused();
  const signInAgain = useSignInAgain(server.origin);
  const { refresh: refreshAlerts } = useAlerts();
  const { refresh: refreshActivity } = useActivity();
  const blocks = useBlocks();
  const people = useBlockedPeople(server.id);
  const loadFailure = useBlockedLoadFailure(server.id);
  // The session's token, for the faces and the unblock: undefined until
  // read, null once the sign-in has ended.
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [refreshing, setRefreshing] = useState(false);

  // The people an unblock is out for (`acting`, read at once so a
  // second press does nothing, `busy` as drawn), and what each one's
  // last refusal said.
  const acting = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const [refusals, setRefusals] = useState<ReadonlyMap<string, string>>(() => new Map());
  // An answer can come after the screen has gone.
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  useEffect(() => {
    if (!focused) return;
    void blocks.load(server.id);
    sessionToken(server.id)
      .catch(() => null)
      // An ended sign-in stays ended: its token may still be kept.
      .then((read) => alive.current && setToken((held) => (held === null ? null : read)));
  }, [focused, blocks, server.id]);
  useServerEvents(server.id, ({ payload }) => {
    if (payload.case === "credentialRevoked") setToken(null);
  });

  const refuse = (userId: string, text: string | undefined) =>
    setRefusals((held) => {
      const next = new Map(held);
      if (text === undefined) next.delete(userId);
      else next.set(userId, text);
      return next;
    });

  const unblock = useCallback(
    async (person: MessageAuthor) => {
      if (!token || acting.current.has(person.id)) return;
      acting.current.add(person.id);
      setBusy(new Set(acting.current));
      refuse(person.id, undefined);
      try {
        await unblockPerson(server.origin, token, person.id);
        blocks.noteUnblocked(server.id, person.id);
        conversationsChanged({ serverId: server.id, unblockedId: person.id });
        void refreshAlerts();
        void refreshActivity();
      } catch (err) {
        if (!alive.current) return;
        if (unauthenticated(err)) setToken(null);
        else refuse(person.id, errorText(err));
      } finally {
        acting.current.delete(person.id);
        if (alive.current) setBusy(new Set(acting.current));
      }
    },
    [token, server.origin, server.id, blocks, refreshAlerts, refreshActivity],
  );

  const pull = async () => {
    setRefreshing(true);
    await blocks.load(server.id);
    if (alive.current) setRefreshing(false);
  };

  let body: ReactNode;
  if (token === null || unauthenticated(loadFailure)) {
    body = (
      <Unavailable
        message={`Your sign-in to ${server.name} has ended. Sign in again to carry on.`}
        action={{ label: "Sign in again", onPress: signInAgain }}
      />
    );
  } else if (people === undefined && loadFailure !== undefined) {
    body = (
      <Unavailable
        message={`Couldn't reach ${hostOf(server.origin)}.`}
        action={{ label: "Try again", onPress: () => void blocks.load(server.id) }}
      />
    );
  } else if (people === undefined || token === undefined) {
    body = <ActivityIndicator style={[styles.spinner, { marginTop: headerHeight + 24 }]} color={theme.textMuted} />;
  } else {
    body = (
      <ScrollView
        testID="blocked-people-list"
        contentContainerStyle={[styles.content, { paddingTop: headerHeight + 4, paddingBottom: insets.bottom + 16 }]}
        scrollIndicatorInsets={{ top: headerHeight - insets.top }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={pull}
            tintColor={theme.textMuted}
            progressViewOffset={headerHeight}
          />
        }
      >
        <Text style={styles.about}>
          Their messages in channels are hidden from you, there are no direct messages either way, and no alerts from
          them.
        </Text>
        {people.length === 0 ? (
          <Text style={styles.empty}>You haven't blocked anyone.</Text>
        ) : (
          <View style={styles.card}>
            {people.map((person, index) => (
              <BlockedRow
                key={person.id}
                person={person}
                origin={server.origin}
                token={token}
                divided={index > 0}
                busy={busy.has(person.id)}
                error={refusals.get(person.id)}
                onUnblock={unblock}
              />
            ))}
          </View>
        )}
      </ScrollView>
    );
  }

  return (
    <View style={styles.screen} testID="blocked-people-screen">
      {body}
      <EdgeFade edge="top" height={insets.top + 20} />
      <ScreenHeader title={<BlockedPeopleTitle serverName={server.name} />} />
    </View>
  );
}

// The server's own word that the session is over.
function unauthenticated(err: unknown): boolean {
  return err instanceof ConnectError && err.code === Code.Unauthenticated;
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.surface,
    },
    spinner: {
      alignSelf: "center",
    },
    content: {
      gap: 14,
      paddingHorizontal: 16,
    },
    about: {
      marginHorizontal: 4,
      color: theme.textMuted,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    // As a section's group on the You tab.
    card: {
      borderRadius: tokens.radiusLg,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.panel,
      overflow: "hidden",
    },
    empty: {
      marginTop: 24,
      color: theme.textMuted,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingBody,
      textAlign: "center",
    },
  });
}
