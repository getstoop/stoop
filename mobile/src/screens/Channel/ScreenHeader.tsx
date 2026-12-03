import { isLiquidGlassAvailable } from "expo-glass-effect";
import { useIsFocused, useRouter } from "expo-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import Animated, { interpolate, useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePushOnce } from "../../hooks/usePushOnce";
import { BackIcon, BellIcon, MutedIcon, SearchIcon } from "../../components/Icons";
import { tokens, useTheme } from "../../theme";
import { type HeaderMenu, type HeaderMute, type HeaderSearch, searchLabel } from "./headerActions";
import Surface from "./Surface";
import TitleMenu from "./TitleMenu";
import { BAR, GAP, SIDE } from "./titleMenuRules";
import { useTitleMenu } from "./useTitleMenu";

// A channel's header, a conversation's and a thread's, floating over
// the head of the list under the status bar as the composer floats over
// its foot, the same on both platforms: a round back button, the title
// in a pill that takes the room between (the screen's title component,
// in a TitlePill), and one capsule holding Search and the bell, when
// the screen has either. All three are the composer's surface (Liquid
// Glass where iOS has it, else the panel under its shadow). The screens
// have no navigation bar of their own (the server's layout): the bar
// gave a title only the room it chose, differently on each platform,
// and cut off what was drawn outside it.
//
// It is drawn in every state of the screen, the title once there is
// one, so there is always a way back. Only its three surfaces take
// touches: the list scrolls under the rest of the row. The list, and
// what stands in for it, clear it by useHeaderClearance.
//
// A screen can make its title a menu (`menu`, the channel's and a
// conversation's): the pill
// is then a button that grows into a card over the row (TitleMenu).
// The row keeps the pill's place and holds the card after it, between
// the back button and the capsule as a screen reader goes, and is as
// tall as the screen so the card's touches are inside it (still only
// its surfaces take any). While the menu is open the back button and
// the capsule fade out under it and are hidden from a screen reader,
// and on iOS so is everything behind the header.

// The room over and under the surfaces (their height is BAR).
const OVER = 6;
const UNDER = 8;

// How long after its screen comes to the front a header's Back does
// nothing: about the stack's own transition.
const SETTLE_MS = 400;

// How far down the screen the header reaches.
export function useHeaderClearance(): number {
  return useSafeAreaInsets().top + OVER + BAR + UNDER;
}

// How far down the header reaches as drawn, for a second floating row
// under it (the call pill, a voice room's switch): its clearance, or
// more once the system's text size has grown the title's pill past the
// bar (TitlePill). `onReach` is for the header.
export function useHeaderReach(): { reach: number; onReach: (height: number) => void } {
  const clearance = useHeaderClearance();
  const [drawn, setDrawn] = useState(0);
  return { reach: Math.max(clearance, drawn), onReach: setDrawn };
}

export default function ScreenHeader({
  title,
  menu,
  search,
  mute,
  onReach,
}: {
  // The screen's title, in its TitlePill; none until it is known.
  title?: ReactNode;
  // What the title opens into; a plain title without.
  menu?: HeaderMenu;
  search?: HeaderSearch;
  mute?: HeaderMute;
  // Told the header's height as laid out (useHeaderReach).
  onReach?: (height: number) => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // One screen back for a tap, however many land before it has gone.
  // A second tap in the same place can also land on the screen
  // underneath as it comes back (the channel's, under a thread), and
  // would take that with it: a header takes no Back until its screen
  // has been in front for a moment.
  const once = usePushOnce();
  const focused = useIsFocused();
  const inFront = useRef(0);
  useEffect(() => {
    if (focused) inFront.current = Date.now();
  }, [focused]);
  const back = () => {
    if (Date.now() - inFront.current < SETTLE_MS) return;
    once(() => router.back());
  };
  const glass = Platform.OS === "ios" && isLiquidGlassAvailable();
  const titleMenu = title && menu ? menu : undefined;
  const menuState = useTitleMenu(focused && !!titleMenu, titleMenu?.of);
  const { open, progress } = menuState;
  // The menu's pill, as drawn, for the place the row keeps for it. The
  // row's other surfaces are centred on it, as on a plain title.
  const [pillHeight, setPillHeight] = useState(BAR);
  const beside = titleMenu && { height: Math.max(BAR, pillHeight), justifyContent: "center" as const };
  // Gone before the card has finished covering them.
  const under = useAnimatedStyle(() => ({ opacity: interpolate(progress.value, [0, 0.6], [1, 0], "clamp") }));
  const covered = {
    accessibilityElementsHidden: open,
    importantForAccessibility: open ? "no-hide-descendants" : "auto",
  } as const;
  return (
    <View
      style={[styles.header, titleMenu && styles.tall, { paddingTop: insets.top + OVER }]}
      pointerEvents="box-none"
      accessibilityViewIsModal={open}
      onLayout={onReach && !titleMenu ? (event) => onReach(event.nativeEvent.layout.height) : undefined}
    >
      <Animated.View style={[beside, under]} {...covered}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={back}
          style={({ pressed }) => pressed && styles.down}
        >
          <Surface glass={glass} style={styles.round}>
            <BackIcon color={theme.text} size={24} />
          </Surface>
        </Pressable>
      </Animated.View>
      {/* Holds the title's place while there is none, so the capsule
          keeps to the right; and a menu's pill's, whose foot is then
          the header's reach. */}
      <View
        style={[styles.title, titleMenu && { minHeight: pillHeight }]}
        pointerEvents="box-none"
        onLayout={
          onReach && titleMenu
            ? (event) => onReach(event.nativeEvent.layout.y + event.nativeEvent.layout.height + UNDER)
            : undefined
        }
      >
        {!titleMenu && title}
      </View>
      {titleMenu && (
        <TitleMenu
          name={titleMenu.name}
          menu={menuState}
          top={insets.top + OVER}
          actions={(search ? 1 : 0) + (mute ? 1 : 0)}
          title={title}
          onPillHeight={setPillHeight}
        >
          {menuState.present && titleMenu.contents(menuState.close)}
        </TitleMenu>
      )}
      {(search || mute) && (
        <Animated.View style={[beside, under]} {...covered}>
          <Surface glass={glass} style={styles.capsule}>
            {search && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={searchLabel(search.spaceName)}
                onPress={search.onPress}
                style={({ pressed }) => [styles.action, pressed && styles.down]}
              >
                <SearchIcon color={theme.text} size={22} />
              </Pressable>
            )}
            {mute && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={mute.label}
                accessibilityState={{
                  selected: mute.muted,
                  disabled: mute.pending || mute.held,
                  busy: mute.pending,
                }}
                disabled={mute.pending || mute.held}
                onPress={mute.onPress}
                style={({ pressed }) => [
                  styles.action,
                  pressed && styles.down,
                  (mute.pending || mute.held) && styles.dim,
                ]}
              >
                {mute.muted ? <MutedIcon color={theme.text} size={22} /> : <BellIcon color={theme.text} size={22} />}
              </Pressable>
            )}
          </Surface>
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    // Over the list and its edges, which are drawn after it: it comes
    // first for a screen reader.
    zIndex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: GAP,
    paddingHorizontal: SIDE,
    paddingBottom: UNDER,
  },
  // With a title menu: the screen's height, over the call pill too,
  // its surfaces at its head.
  tall: {
    bottom: 0,
    zIndex: 2,
    alignItems: "flex-start",
  },
  round: {
    width: BAR,
    height: BAR,
    borderRadius: tokens.radiusPill,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    flex: 1,
    minHeight: BAR,
  },
  // As wide as what it holds: a circle around one, a capsule around
  // two.
  capsule: {
    flexDirection: "row",
    alignItems: "center",
    height: BAR,
    borderRadius: tokens.radiusPill,
  },
  action: {
    width: BAR,
    height: BAR,
    alignItems: "center",
    justifyContent: "center",
  },
  down: {
    opacity: 0.6,
  },
  dim: {
    opacity: tokens.disabled,
  },
});
