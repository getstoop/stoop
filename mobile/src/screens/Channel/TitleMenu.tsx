import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { createContext, type ReactNode, useState } from "react";
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, { interpolate, useAnimatedStyle } from "react-native-reanimated";
import { CloseIcon } from "../../components/Icons";
import { useTheme } from "../../theme";
import { BAR, MENU_SIDE, SIDE, titleMenuCloseLabel, titleMenuFrame } from "./titleMenuRules";
import type { TitleMenuState } from "./useTitleMenu";

// A header's title as a menu: the title's pill, which a tap grows into
// a card over the head of the screen, in place. The card widens to the
// screen's edges, over the back button and the header's capsule (which
// the header fades out), and grows down to what it holds (`children`,
// the screen's to choose: the channel's is ChannelTitleMenu, a
// conversation's ConversationTitleMenu); the
// title's words stay where they are. An X stands where the back button
// was, inside the card. The X, a tap anywhere else, and what
// useTitleMenu listens for close it. Nothing behind is dimmed.
//
// It is one surface throughout, the header's (Liquid Glass where iOS
// has it, less clear while open so its words read over the messages;
// else the panel), placed over the header's row, which keeps the
// pill's place and is as tall as the screen for it (ScreenHeader):
// Android gives a touch only to what is inside its parent. It comes
// between the back button and the capsule, as a screen reader goes.
// The title is laid out at the pill's width in both states, and what
// the card holds at the open card's, so no line wraps again on the
// way. What it holds is drawn, unseen, before the card moves, so the
// card knows how far down it grows (useTitleMenu).

// The title in a menu's pill is the button that opens it
// (TitleMenuButton), told this.
export type TitleMenuButtonState = Pick<TitleMenuState, "open" | "progress" | "closes" | "toggle"> & {
  name: string;
  // The least height of the button: the bar's, less the card's border.
  minHeight: number;
};
export const TitleMenuContext = createContext<TitleMenuButtonState | null>(null);

// How much of the panel is laid over the open card's glass. Not the
// disabled opacity: a tint, by eye.
const GLASS_TINT = 0.8;

export default function TitleMenu({
  name,
  menu,
  top,
  actions,
  title,
  onPillHeight,
  children,
}: {
  // What a screen reader calls it: "channel menu".
  name: string;
  menu: TitleMenuState;
  // Where the pill starts, from the top of the screen.
  top: number;
  // How many buttons the header's capsule holds.
  actions: number;
  // The screen's title, in its TitlePill.
  title: ReactNode;
  // The pill's height, for the place the header's row keeps for it.
  onPillHeight: (height: number) => void;
  children: ReactNode;
}) {
  const theme = useTheme();
  const glass = Platform.OS === "ios" && isLiquidGlassAvailable();
  const { open, present, progress, more, closes, toggle, close, onContents } = menu;
  const { closedLeft, closedRight, closedWidth, openLeft, openRight, openWidth } = titleMenuFrame(
    useWindowDimensions().width,
    actions,
  );
  // The surface's border, where it has one, is inside it: the pill is
  // the bar's height with it, as a plain title's is (TitlePill).
  const edge = glass ? 0 : 2 * StyleSheet.hairlineWidth;
  const [titleHeight, setTitleHeight] = useState(BAR - edge);
  const pillHeight = titleHeight + edge;
  const left = closedLeft - openLeft;
  const right = closedRight - openRight;

  const card = useAnimatedStyle(() => ({
    left: closedLeft - left * progress.value,
    right: closedRight - right * progress.value,
    height: pillHeight + more.value * progress.value,
  }));
  // What the card holds keeps its place on the screen as the card's
  // left edge moves out from under it.
  const held = useAnimatedStyle(() => ({ transform: [{ translateX: left * (progress.value - 1) }] }));
  const contents = useAnimatedStyle(() => ({ opacity: interpolate(progress.value, [0.3, 1], [0, 1], "clamp") }));
  const cross = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ rotate: `${45 * (progress.value - 1)}deg` }],
  }));
  const tint = useAnimatedStyle(() => ({ opacity: GLASS_TINT * progress.value }));

  return (
    <>
      {/* Not a stop for a screen reader, which has the X. */}
      {open && (
        <Pressable
          style={styles.outside}
          onPress={close}
          accessible={false}
          importantForAccessibility="no"
          testID="title-menu-outside"
        />
      )}
      <Animated.View
        style={[
          styles.card,
          { top, borderRadius: pillHeight / 2 },
          !glass && {
            backgroundColor: theme.panel,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.border,
            boxShadow: theme.scheme === "dark" ? "0 6px 20px rgba(0, 0, 0, 0.35)" : "0 6px 20px rgba(30, 25, 20, 0.16)",
          },
          card,
        ]}
        onAccessibilityEscape={close}
      >
        {/* The glass shapes itself by its own corners, not by the clip. */}
        {glass && (
          <GlassView
            glassEffectStyle="regular"
            colorScheme={theme.scheme}
            style={[StyleSheet.absoluteFill, { borderRadius: pillHeight / 2 }]}
          />
        )}
        {glass && <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: theme.panel }, tint]} />}
        <Animated.View style={[{ width: openWidth - edge }, held]}>
          {present && (
            <Animated.View
              style={[styles.close, { height: titleHeight }, cross]}
              pointerEvents={open ? "auto" : "none"}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={titleMenuCloseLabel(name)}
                onPress={close}
                style={({ pressed }) => [styles.cross, pressed && styles.down]}
                testID="title-menu-close"
              >
                <CloseIcon color={theme.text} size={22} />
              </Pressable>
            </Animated.View>
          )}
          <View
            style={{ marginLeft: left, width: closedWidth - edge }}
            onLayout={(event) => {
              const height = event.nativeEvent.layout.height;
              setTitleHeight(height);
              onPillHeight(height + edge);
            }}
          >
            <TitleMenuContext.Provider value={{ name, open, progress, closes, toggle, minHeight: BAR - edge }}>
              {title}
            </TitleMenuContext.Provider>
          </View>
          {present && (
            <Animated.View
              style={contents}
              pointerEvents={open ? "auto" : "none"}
              onLayout={(event) => onContents(event.nativeEvent.layout.height)}
            >
              {children}
            </Animated.View>
          )}
        </Animated.View>
      </Animated.View>
    </>
  );
}

const styles = StyleSheet.create({
  // Over the row's back button and capsule, and all of the screen.
  outside: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 1,
  },
  card: {
    position: "absolute",
    overflow: "hidden",
    zIndex: 2,
  },
  // Where the back button stands in the header's row.
  close: {
    position: "absolute",
    top: 0,
    left: SIDE - MENU_SIDE,
    width: BAR,
    justifyContent: "center",
    zIndex: 1,
  },
  cross: {
    width: BAR,
    height: BAR,
    alignItems: "center",
    justifyContent: "center",
  },
  down: {
    opacity: 0.6,
  },
});
