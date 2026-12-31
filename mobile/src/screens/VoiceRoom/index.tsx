import { isLiquidGlassAvailable } from "expo-glass-effect";
import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Keyboard, Linking, Platform, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ScrollViewMarker } from "react-native-screens/experimental";
import { setChannelMuted } from "../../api/channels";
import { errorText } from "../../api/errors";
import { useCall, useCallActions } from "../../call/CallProvider";
import { cameraLine, connectionLine, failureLine, footState, offersSettings } from "../../call/call";
import { offersCameraOff } from "../../call/callBar";
import { type Picture, pictureOf } from "../../call/video";
import { usePushOnce } from "../../hooks/usePushOnce";
import { useVoiceRoster } from "../../realtime/RealtimeProvider";
import { inRoom } from "../../realtime/voice";
import type { SavedServer } from "../../servers";
import { type Theme, useTheme } from "../../theme";
import Channel from "../Channel";
import ChannelOutcome from "../Channel/ChannelOutcome";
import EdgeBlur from "../Channel/EdgeBlur";
import EdgeFade from "../Channel/EdgeFade";
import { channelMute } from "../Channel/headerActions";
import ScreenHeader, { useHeaderClearance, useHeaderReach } from "../Channel/ScreenHeader";
import ShareScreen from "./ShareScreen";
import Stage from "./Stage";
import StageFoot from "./StageFoot";
import OutputSheet from "./OutputSheet";
import { hereLine, stagePeople } from "./stageRules";
import { chatWaiting, opensOn, type Side } from "./switchRules";
import { useVoiceRoom } from "./useVoiceRoom";
import ViewSwitch, { SWITCH_CLEARANCE } from "./ViewSwitch";
import VoiceTitle from "./VoiceTitle";

// A voice room, pushed over its space (the room's row on the Spaces
// tab opens it): a channel's floating header (ScreenHeader) titled
// with the room, its space and how many are here, a second floating
// row under it with the Call | Chat switch (ViewSwitch), and under
// both the side the switch shows.
//
// Call, which the room opens on, is the Stage: a tile for everyone in
// the room, live from the socket's roster, over a foot that names them
// above Join. Join puts the phone in the room's call, which the app
// holds above this screen (src/call): the foot then offers Mute,
// Camera, Output and Leave, this account is a tile like anyone, through
// the roster, whoever is speaking wears a ring, and anyone whose
// camera is on is its picture in their tile, this phone's own included
// once Camera has turned it on. A screen someone shares is
// on top of the Stage, and a press shows it full screen (ShareScreen).
// Leaving the screen
// keeps the call, its camera still sent if it was on, and coming back
// finds it. While the call's connection
// is being tried again the foot says "Reconnecting…" over the controls
// ("Establishing connection…" while the server has yet to place it),
// the tiles stay as the roster has them and nobody wears a ring; a call
// lost for good is back at Join under "Call ended. Try again.".
//
// Chat is the room's own chat, which is the room's channel: the channel
// screen (screens/Channel) drawn under this header, with all a channel
// has, read and written without joining. Opening it reads it, as a
// channel. Seen from Call, Chat wears a dot while messages wait there;
// in this room's call, Call wears a green wave on both sides, and on
// Chat the call's Mute sits beside the switch (Output and Leave stay
// on the Stage). Opened at a message (`focusId`: the search's row, an
// Activity card, a tapped notification), the room opens on Chat, at it;
// going to Call forgets the message. Asked for again while it is open,
// from outside or a screen over it, this same screen goes to the side
// and the message asked for (hooks/useOpenPlace).
//
// Search in the header searches the room's space narrowed to the room's
// chat; the bell mutes the room, or unmutes it, as its row's menu does.
// The room and its space are useVoiceRoom's.
export default function VoiceRoom({
  server,
  spaceId,
  channelId,
  focusId,
  focusAt,
  toChat = false,
}: {
  server: SavedServer;
  spaceId: string;
  channelId: string;
  // The message to open the chat at, from the route.
  focusId?: string;
  // Which ask of a room already open this is, from the route.
  focusAt?: string;
  // Whether to open on the chat with no message.
  toChat?: boolean;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderClearance();
  // The switch starts where the header ends as drawn.
  const { reach, onReach } = useHeaderReach();
  const router = useRouter();
  const pushOnce = usePushOnce();
  const roster = useVoiceRoster(server.id);
  const { view, reload, retry } = useVoiceRoom(server, spaceId, channelId);
  const [footHeight, setFootHeight] = useState(0);

  const call = useCall();
  const {
    join,
    leave,
    toggleMute: toggleMic,
    toggleCamera,
    flipCamera,
    chooseOutput,
    openOutputPicker,
    dismiss,
  } = useCallActions();
  const room = useMemo(() => ({ serverId: server.id, spaceId, channelId }), [server.id, spaceId, channelId]);
  const foot = footState(call, room);
  const inCall = foot === "joined";
  // A picture is received for as long as a tile draws it (CallPicture),
  // and a screen pushed over this one (a thread from the room's chat,
  // the search) leaves the Stage mounted under it: so the tiles go back
  // to avatars while this screen is not the one in front. This phone's
  // own camera goes on being sent meanwhile; only its drawing stops.
  const focused = useIsFocused();
  const pictures = inCall && call && focused ? call.pictures : NO_PICTURES;
  // Whose shared screen is shown full screen (ShareScreen).
  const [watching, setWatching] = useState<string | null>(null);
  // The Output control's list, where the app draws it (LISTS_OUTPUTS).
  const [choosingOutput, setChoosingOutput] = useState(false);
  // A call that ends under the open list takes the list with it, and
  // the next call doesn't open one nobody asked for.
  if (choosingOutput && !inCall) setChoosingOutput(false);

  const closeShare = useCallback(() => setWatching(null), []);

  // The side shown: what the room was opened for, and again for what is
  // asked of it while it is up (a message, or Join on an event).
  const [side, setSide] = useState<Side>(() => opensOn(focusId, toChat));
  const askedAt = useRef(focusAt);
  if (askedAt.current !== focusAt) {
    askedAt.current = focusAt;
    setSide(opensOn(focusId, toChat));
  }
  // The share ending, or the call, takes the full screen away with it,
  // and so does Chat taking the Stage's place under it (a message
  // opened from outside).
  const watched = watching && side === "call" ? pictureOf(pictures, watching, "screen") : undefined;
  if (watching && !watched) setWatching(null);
  const show = (next: Side) => {
    if (next === side) return;
    Keyboard.dismiss();
    // The message Chat was opened at has been seen: Chat next opens as
    // a channel does, and the same message asked for again is news.
    if (next === "call" && focusId) router.setParams({ focus: undefined });
    setSide(next);
  };
  // A failed join, or a lost call, is this visit's news: gone on leaving
  // the screen.
  useEffect(() => dismiss, [dismiss]);

  const openSearch = useCallback(
    () =>
      pushOnce(() =>
        router.push({ pathname: "/s/[id]/space/[spaceId]/search", params: { id: server.id, spaceId, c: channelId } }),
      ),
    [pushOnce, router, server.id, spaceId, channelId],
  );

  // A mute asked for: the bell waits for the server's answer and the
  // reload that shows it, and a second tap meanwhile does nothing.
  const [muting, setMuting] = useState(false);
  const mutingNow = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const ready = view.state === "ready" ? view : undefined;
  const toggleMute = () => {
    if (mutingNow.current || !ready) return;
    const muted = !ready.channel.muted;
    mutingNow.current = true;
    setMuting(true);
    setChannelMuted(server.origin, ready.token, channelId, muted)
      .then(reload, (err) => {
        if (alive.current) Alert.alert(muted ? "Couldn't mute the channel" : "Couldn't unmute the channel", errorText(err));
      })
      .finally(() => {
        mutingNow.current = false;
        if (alive.current) setMuting(false);
      });
  };

  // Who is in the room, or undefined while the socket hasn't said, in
  // the roster's order: as they joined, as far as the app has seen
  // (realtime/voice).
  const people = ready && roster ? stagePeople(inRoom(roster, channelId), ready.members) : undefined;

  const top = (
    <ScreenHeader
      onReach={onReach}
      title={ready && <VoiceTitle name={ready.channel.name} spaceName={ready.space.name} count={people?.length} />}
      search={ready ? { spaceName: ready.space.name, onPress: openSearch } : undefined}
      mute={
        ready
          ? { ...channelMute("channel", ready.channel.muted, ready.space.muted), pending: muting, onPress: toggleMute }
          : undefined
      }
    />
  );

  if (view.state === "loading") {
    return (
      <View style={styles.screen}>
        {top}
        <ActivityIndicator style={{ marginTop: 24 + headerHeight }} color={theme.textMuted} />
      </View>
    );
  }
  if (view.state !== "ready") {
    return (
      <View style={styles.screen}>
        {top}
        <ChannelOutcome outcome={view.state} server={server} spaceId={spaceId} onRetry={retry} />
      </View>
    );
  }

  // Both sides start under the header and the switch.
  const clearance = reach + SWITCH_CLEARANCE;
  const stage = (
    <Stage
      people={people}
      speaking={inCall && call ? call.speaking : NOBODY}
      // Full screen covers the Stage, which draws nothing meanwhile:
      // only the share shown is received.
      pictures={watched ? NO_PICTURES : pictures}
      onWatch={setWatching}
      onFlipCamera={() => void flipCamera()}
      origin={server.origin}
      token={view.token}
      top={clearance}
      bottom={footHeight}
    />
  );
  const Edge = Platform.OS === "ios" && isLiquidGlassAvailable() ? EdgeBlur : EdgeFade;
  const notice = inCall ? connectionLine(call) : "";

  return (
    <View style={styles.screen}>
      {top}
      <ViewSwitch
        top={reach}
        side={side}
        inCall={inCall}
        waiting={chatWaiting(view.channel, view.space.muted, side)}
        alert={view.channel.alertCount > 0}
        onSide={show}
        mic={side === "chat" && inCall ? { muted: !!call?.muted, onToggle: () => void toggleMic() } : undefined}
        onCameraOff={side === "chat" && inCall && offersCameraOff(call) ? () => void toggleCamera() : undefined}
      />
      {side === "chat" ? (
        <Channel server={server} spaceId={spaceId} channelId={channelId} focusId={focusId} focusAt={focusAt} under={clearance} />
      ) : (
        <>
          {/* As a channel's list (ComposerDock): no system fade under the
              status bar on iOS 26, and the app's own edge there instead. */}
          {Platform.OS === "ios" ? (
            <ScrollViewMarker style={styles.fill} scrollEdgeEffects={noFade}>
              {stage}
            </ScrollViewMarker>
          ) : (
            stage
          )}
          <Edge edge="top" height={insets.top + FADE_IN} />
          <StageFoot
            line={hereLine(people?.map((person) => person.name) ?? [])}
            // What the call says of its connection comes before a camera
            // that didn't come on, which stays said for the rest of the
            // call and would hide it.
            failure={failureLine(call, room) || (notice ? "" : cameraLine(call, room))}
            notice={notice}
            onOpenSettings={!notice && offersSettings(call, room) ? openSettings : undefined}
            state={foot}
            muted={inCall && !!call?.muted}
            camera={inCall && !!call?.camera}
            onJoin={() => void join(room)}
            output={call?.output ?? NO_OUTPUT}
            onToggleMute={() => void toggleMic()}
            onToggleCamera={() => void toggleCamera()}
            onOutput={() => (LISTS_OUTPUTS ? setChoosingOutput(true) : openOutputPicker())}
            onLeave={() => void leave()}
            onHeight={setFootHeight}
          />
          {watched && (
            <ShareScreen
              share={watched}
              name={people?.find((person) => person.userId === watched.userId)?.name ?? "Someone"}
              muted={!!call?.muted}
              onToggleMute={() => void toggleMic()}
              onClose={closeShare}
            />
          )}
          {choosingOutput && inCall && call && (
            <OutputSheet
              outputs={call.outputs}
              current={call.output.kind}
              onChoose={(kind) => void chooseOutput(kind)}
              onClose={() => setChoosingOutput(false)}
            />
          )}
        </>
      )}
    </View>
  );
}

const NOBODY: string[] = [];
const NO_PICTURES: Picture[] = [];

// Where Output opens its list. Android has no picker of outputs of its
// own, so the app lists them in a sheet (OutputSheet); iOS has one, and
// shows that.
const LISTS_OUTPUTS = Platform.OS === "android";
// What the foot is handed outside a call, where it draws no Output.
const NO_OUTPUT = { kind: "speaker", name: "" } as const;

// The app's page in the system's settings, where the microphone or the
// camera is allowed after a refusal. Going there is going to the
// background (CallProvider), which forgets a join refused the microphone:
// coming back finds Join, which asks again. A call refused the camera goes
// on.
const openSettings = () => void Linking.openSettings().catch(() => {});

const noFade ={ top: "hidden", bottom: "hidden", left: "hidden", right: "hidden" } as const;

// How far past the status bar the top edge reaches, as a channel's.
const FADE_IN = 20;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.surface,
    },
    fill: {
      flex: 1,
    },
  });
}
