import { badgeCount } from "@stoop/core/unreads";
import { Tabs } from "expo-router";
import { BottomTabBar } from "expo-router/tabs";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useActivityBadge } from "../../../../activity/ActivityProvider";
import { markLabel } from "../../../../activity/feed";
import { useAlerts } from "../../../../alerts/AlertsProvider";
import { messagesTabLabel } from "../../../../alerts/store";
import { BellIcon, MessagesIcon, PersonIcon, SpacesIcon } from "../../../../components/Icons";
import CallBar from "../../../../components/CallBar";
import ServerChip from "../../../../components/ServerChip";
import { TAB_BAR_OVERLAP, useTabRow } from "../../../../hooks/useServerChipRoom";
import { tokens, useTheme } from "../../../../theme";

// A server's four tabs, at the bottom of its stack (../_layout.tsx). This
// drawn tab bar is Android's; iOS uses the system's own (_layout.ios.tsx).
// Each tab's screen puts its own heading in its body, so the tabs carry
// no header. Activity's badge is a dot, red for something for you, the
// unread dot for a thread's new replies alone (src/activity), and
// Messages' the unread messages in your conversations (src/alerts), each
// hidden at none.
// With more than one server saved the server chip is docked on the bar,
// part of it; in a call the call bar is, in the chip's place, with any
// number of servers. The top of the bar (the row's, when one shows) is rounded
// as a sheet's is: the bar is pulled up over the foot of the screen by
// the radius, so the screen shows in the corners, and the screens' lists
// pad by as much (hooks/useServerChipRoom.ts).
// The tab a server opens on when nothing in the URL names one, as when
// the switcher swaps a server in: Spaces, which lives in its own folder
// as a stack, so the tabs can't tell it is the first by its name.
export const unstable_settings = { anchor: "(spaces)" };

// The bar's own height is iOS's (49), which leaves the icons 5 under its
// top line while the system's gesture area gives the labels air below:
// this much more goes above the icons, so the bar reads even.
const TAB_BAR_HEIGHT = 49;

// Activity's badge, empty, drawn as a dot the size of a channel's unread
// dot: red for something for you, the unread dot's colour for a thread's
// new replies alone (the colours are the theme's, below).
const DOT = { minWidth: 8, height: 8, borderRadius: 4, paddingHorizontal: 0 } as const;
const TAB_BAR_TOP_ROOM = 8;

// The tab bar lets a badge be no wider than the box round its icon, 31,
// which cuts "99+" to "9…". Messages' box is wider by this much on each
// side, wide enough for "99+" at the largest font size too; the margin
// keeps the wider box from moving anything. The tab bar pins a badge by
// its end, 3 past the box, so a wide one grows back across the icon;
// this one is pinned by its start instead, where a one-digit badge's
// start falls (a badge is BADGE_SIZE across at its narrowest), and grows
// away from the icon.
const BADGE_ROOM = 20;
const BADGED_ICON = { width: 31 + 2 * BADGE_ROOM, marginHorizontal: -BADGE_ROOM } as const;
const BADGE_SIZE = 25 * 0.75;
const BADGE_START = BADGE_ROOM + 31 + 3 - BADGE_SIZE;

export default function TabsLayout() {
  const theme = useTheme();
  const alerting = useActivityBadge();
  const { messages: unread } = useAlerts();
  const badgeStyle = { start: BADGE_START, end: undefined, backgroundColor: theme.danger, color: theme.onAccent };
  const row = useTabRow();
  const insets = useSafeAreaInsets();

  return (
    <Tabs
      tabBar={(props) => (
        <View
          style={{
            marginTop: -TAB_BAR_OVERLAP,
            borderTopLeftRadius: tokens.radiusLg,
            borderTopRightRadius: tokens.radiusLg,
            borderWidth: StyleSheet.hairlineWidth,
            borderBottomWidth: 0,
            borderColor: theme.border,
            backgroundColor: theme.panel,
            overflow: "hidden",
          }}
        >
          {row === "call" ? <CallBar lined={false} /> : row === "chip" && <ServerChip lined={false} />}
          <BottomTabBar {...props} />
        </View>
      )}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.accent,
        tabBarInactiveTintColor: theme.textMuted,
        tabBarStyle: {
          backgroundColor: theme.panel,
          // The line over the tabs is the row's foot; with no row the
          // rounded top draws its own.
          borderTopColor: theme.border,
          borderTopWidth: row ? StyleSheet.hairlineWidth : 0,
          height: TAB_BAR_HEIGHT + TAB_BAR_TOP_ROOM + insets.bottom,
          paddingTop: TAB_BAR_TOP_ROOM,
        },
        tabBarLabelStyle: { fontSize: 11, fontWeight: "600" },
        sceneStyle: { backgroundColor: theme.surface },
      }}
    >
      <Tabs.Screen
        name="(spaces)"
        options={{
          title: "Spaces",
          tabBarButtonTestID: "tab-spaces",
          tabBarIcon: ({ color }) => <SpacesIcon color={color} />,
        }}
      />
      <Tabs.Screen
        name="activity"
        options={{
          title: "Activity",
          tabBarButtonTestID: "tab-activity",
          // A dot is an empty badge drawn small.
          tabBarBadge: alerting ? "" : undefined,
          // The dot said, as web's rail says it (feed.ts markLabel).
          tabBarAccessibilityLabel: markLabel("Activity", alerting),
          tabBarBadgeStyle: [DOT, { backgroundColor: alerting === "alert" ? theme.danger : theme.text }],
          tabBarIcon: ({ color }) => <BellIcon color={color} />,
        }}
      />
      <Tabs.Screen
        name="messages"
        options={{
          title: "Messages",
          tabBarButtonTestID: "tab-messages",
          tabBarBadge: unread > 0 ? badgeCount(unread) : undefined,
          tabBarAccessibilityLabel: messagesTabLabel(unread),
          tabBarBadgeStyle: badgeStyle,
          tabBarIconStyle: BADGED_ICON,
          tabBarIcon: ({ color }) => <MessagesIcon color={color} />,
        }}
      />
      <Tabs.Screen
        name="you"
        options={{
          title: "You",
          tabBarButtonTestID: "tab-you",
          tabBarIcon: ({ color }) => <PersonIcon color={color} />,
        }}
      />
    </Tabs>
  );
}
