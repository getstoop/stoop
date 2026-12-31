import { voiceRooms } from "@stoop/core/channelHeader";
import { EVENT_GROUP_TITLES, eventGroups } from "@stoop/core/eventList";
import { eventPermissions } from "@stoop/core/scheduledEvents";
import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import * as Haptics from "expo-haptics";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { hostOf } from "../../api/probe";
import { useMinuteClock } from "../../hooks/useMinuteClock";
import { useOpenPlace } from "../../hooks/useOpenPlace";
import { usePushOnce } from "../../hooks/usePushOnce";
import { useSheetNotice } from "../../hooks/useSheetNotice";
import { useSignInAgain } from "../../hooks/useSignInAgain";
import type { SavedServer } from "../../servers";
import { type Theme, tokens, useTheme } from "../../theme";
import EdgeFade from "../Channel/EdgeFade";
import { chatRoute } from "../Channel/chatRoute";
import { roomRoute } from "../Channel/routes";
import ScreenHeader, { useHeaderClearance } from "../Channel/ScreenHeader";
import Unavailable from "../Channel/Unavailable";
import { pullSaysUnreached } from "../Spaces/reloads";
import EventEditForm from "./EventEditForm";
import EventListRow from "./EventListRow";
import EventRowMenu from "./EventRowMenu";
import EventsTitle from "./EventsTitle";
import { type EventListItem, eventListItems } from "./eventListRules";
import { useEvents } from "./useEvents";

// Said under the list, and on its own when there is nothing to list.
const WHERE_FROM =
  "You see events from public channels and from private channels you belong to. To add one, open a channel and choose Event from the plus button.";

// A space's events, for everyone in it: web's Events page as a screen
// pushed over the tabs, from the Events button under the space's name
// (Spaces/SpaceActions). The floating header, its title "Events" over the
// space's name, over the events happening now, this week and later
// (core/eventList eventGroups, shared with web's Events page, read from the minute clock, so an event
// moves into Happening now and off the list as the minute turns), one
// card per event (EventListRow). Past and cancelled events are not
// listed. A row opens the channel at the card, ringed, as a report's
// View in channel does; every action on an event is on its card there,
// but for one: on the reader's own row while the event is still open, a
// long press opens a menu with Edit event (EventRowMenu), which opens
// the card's own form once the menu has gone (EventEditForm); a screen
// reader has Edit event as an action on the row. A save asks the list
// again at once.
// A row happening now in a room the reader can join has a Join button
// that pushes the room, as the card's own Join does. A note under the
// list says whose events these are and how to add one; with none, it
// says so first. The list is kept current by useEvents and a pull loads
// it again, saying so when the server can't be reached (once the menu or
// the form, if one is up, has gone). The sign-in ended, the space no longer the reader's, a
// server without events and the server out of reach are said in the
// list's place.
export default function Events({ server, spaceId }: { server: SavedServer; spaceId: string }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderClearance();
  const openPlace = useOpenPlace();
  const pushOnce = usePushOnce();
  const signInAgain = useSignInAgain(server.origin);
  const now = useMinuteClock();
  const { load, refresh, retry } = useEvents(server, spaceId);
  const ready = load.state === "ready" ? load : null;
  // Who the reader is comes with the list (GetMe), so a tick never waits
  // on another screen's load.
  const myUserId = ready?.data.myUserId ?? "";
  const [refreshing, setRefreshing] = useState(false);

  // A pull's answer can come after the screen has gone.
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  const data = ready?.data;
  const channels = useMemo(() => new Map((data?.channels ?? []).map((channel) => [channel.id, channel])), [data]);
  const rooms = useMemo(() => voiceRooms(data?.channels ?? []), [data]);
  const items = useMemo(() => eventListItems(eventGroups(data?.cards ?? [], now)), [data, now]);

  // Counts the taps, should one go nowhere and another follow.
  const asks = useRef(0);
  const open = useCallback(
    (card: Message) =>
      pushOnce(() => {
        const kind = channels.get(card.channelId)?.kind;
        const ask = `${Date.now()}.${++asks.current}`;
        openPlace(chatRoute(server.id, spaceId, card.channelId, kind, card.id, ask));
      }),
    [pushOnce, openPlace, channels, server.id, spaceId],
  );
  const join = useCallback(
    (room: Channel) => pushOnce(() => openPlace(roomRoute(server.id, spaceId, room.id))),
    [pushOnce, openPlace, server.id, spaceId],
  );

  // Edit event, on the reader's own rows while the event is still open
  // (core/scheduledEvents eventPermissions): the row whose menu is up,
  // the one whose form is, and the one picked in the menu, whose form
  // opens once the menu has gone (closeMenu).
  const [menuFor, setMenuFor] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const editNext = useRef<Message | null>(null);
  const openMenu = useCallback((card: Message) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setMenuFor(card);
  }, []);
  const closeMenu = useCallback(() => {
    setMenuFor(null);
    const next = editNext.current;
    editNext.current = null;
    if (next) setEditing(next);
  }, []);
  const mayEdit = (card: Message) =>
    eventPermissions({ message: card, myUserId, canModerate: false, canPin: false, now }).edit;
  const editingChannel = editing ? channels.get(editing.channelId) : undefined;

  // What a pull says, and a save refused after its form began to go,
  // waits for the menu and the form to go: on iOS an
  // alert over either goes with it (hooks/useSheetNotice). Read from
  // what is drawn, so the menu handing over to the form is one sheet,
  // and a sheet that goes with the list (the sign-in ended, the event's
  // channel gone) holds nothing back.
  const { say, opened, closed } = useSheetNotice();
  const sheetUp = !!(menuFor && data) || !!(editing && ready && editingChannel);
  useEffect(() => {
    if (!sheetUp) return;
    opened();
    return () => {
      // Nothing is said once the screen has gone.
      if (alive.current) closed();
    };
  }, [sheetUp, opened, closed]);

  // A save can be refused after the screen has gone too (the form
  // cancelled with the save still out, then the header's back): said at
  // once then, the notice being held for a sheet that will never be closed.
  const saveRefused = useCallback(
    (title: string, body?: string) => (alive.current ? say(title, body) : Alert.alert(title, body)),
    [say],
  );

  const pull = async () => {
    setRefreshing(true);
    const failed = await refresh();
    if (!alive.current) return;
    setRefreshing(false);
    if (pullSaysUnreached(load, failed)) say(`Couldn't reach ${hostOf(server.origin)}.`);
  };

  let body: ReactNode;
  if (load.state === "loading") {
    body = <ActivityIndicator style={[styles.spinner, { marginTop: headerHeight + 24 }]} color={theme.textMuted} />;
  } else if (load.state === "ended") {
    body = (
      <Unavailable
        message={`Your sign-in to ${server.name} has ended. Sign in again to carry on.`}
        action={{ label: "Sign in again", onPress: signInAgain }}
      />
    );
  } else if (load.state === "gone") {
    body = <Unavailable message="You are no longer in this space." />;
  } else if (load.state === "outdated") {
    body = <Unavailable message="This server needs an update first." />;
  } else if (load.state === "failed") {
    body = (
      <Unavailable message={`Couldn't reach ${hostOf(server.origin)}.`} action={{ label: "Try again", onPress: retry }} />
    );
  } else {
    const voiceOn = load.data.space.voiceEnabled;
    body = (
      <FlatList<EventListItem>
        testID="events-list"
        data={items}
        keyExtractor={(item) => (item.kind === "heading" ? `heading-${item.key}` : item.card.id)}
        renderItem={({ item }) =>
          item.kind === "heading" ? (
            <Text style={styles.heading} accessibilityRole="header">
              {EVENT_GROUP_TITLES[item.key]}
            </Text>
          ) : (
            <EventListRow
              card={item.card}
              channel={channels.get(item.card.channelId)}
              rooms={rooms}
              voiceOn={voiceOn}
              now={now}
              myUserId={myUserId}
              onPress={open}
              onJoin={join}
              onMenu={mayEdit(item.card) ? openMenu : undefined}
              onEdit={mayEdit(item.card) ? setEditing : undefined}
            />
          )
        }
        ItemSeparatorComponent={Gap}
        ListEmptyComponent={
          <View style={styles.none} accessibilityRole="alert">
            <Text style={styles.words}>No upcoming events.</Text>
            <Text style={styles.note}>{WHERE_FROM}</Text>
          </View>
        }
        ListFooterComponent={items.length > 0 ? <Text style={styles.footer}>{WHERE_FROM}</Text> : undefined}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={pull}
            tintColor={theme.textMuted}
            progressViewOffset={headerHeight}
          />
        }
        contentContainerStyle={{ paddingTop: headerHeight, paddingBottom: insets.bottom + 16 }}
      />
    );
  }

  return (
    <View style={styles.screen} testID="events-screen">
      {body}
      <EdgeFade edge="top" height={insets.top + 20} />
      <ScreenHeader title={<EventsTitle spaceName={ready?.data.space.name} />} />
      {menuFor && data && (
        <EventRowMenu
          row={
            <EventListRow
              card={menuFor}
              channel={channels.get(menuFor.channelId)}
              rooms={rooms}
              voiceOn={data.space.voiceEnabled}
              now={now}
              myUserId={myUserId}
              onPress={() => {}}
              onJoin={() => {}}
            />
          }
          onEdit={() => {
            editNext.current = menuFor;
          }}
          onClose={closeMenu}
        />
      )}
      {editing && ready && editingChannel && (
        <EventEditForm
          key={editing.id}
          card={editing}
          channel={editingChannel}
          space={ready.data.space}
          channels={ready.data.channels}
          origin={server.origin}
          token={ready.token}
          onSaved={() => void refresh()}
          notify={saveRefused}
          onClose={() => setEditing(null)}
        />
      )}
    </View>
  );
}

// The room between two rows, and between a heading and its first row.
function Gap() {
  return <View style={gapStyle.gap} />;
}

const gapStyle = StyleSheet.create({ gap: { height: 6 } });

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.surface,
    },
    spinner: {
      alignSelf: "center",
    },
    heading: {
      paddingTop: 14,
      paddingHorizontal: 16,
      color: theme.textMuted,
      fontSize: tokens.textXs,
      fontWeight: "600",
      letterSpacing: 0.66,
      textTransform: "uppercase",
    },
    footer: {
      paddingTop: 14,
      paddingHorizontal: 20,
      color: theme.textMuted,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    none: {
      gap: 8,
      paddingHorizontal: 20,
    },
    words: {
      marginTop: 8,
      color: theme.textMuted,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingBody,
    },
    note: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
  });
}
