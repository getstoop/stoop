import { badgeCount } from "@stoop/core/unreads";
import { NativeTabs } from "expo-router/native-tabs";
import { useActivityBadge } from "../../../../activity/ActivityProvider";
import { useAlerts } from "../../../../alerts/AlertsProvider";
import ServerChipSlot from "../../../../components/ServerChipSlot";
import { serverChipPlace, useTabRow } from "../../../../hooks/useServerChipRoom";
import { useTheme } from "../../../../theme";

// On iOS the four tabs are the system's own tab bar (Liquid Glass from
// iOS 26), with SF Symbols for icons, as the native back button the
// pushed screens already have. Android keeps the drawn bar in
// _layout.tsx until it has icons of its own. Activity's badge is its two
// tabs' unread items added up (src/activity; the dot Android draws for
// new thread replies alone is the bell with a dot here), and Messages' the unread
// messages in your conversations (src/alerts), each hidden at none.
// With more than one server saved the server chip sits in the bar's own
// slot over it, from iOS 26, which has one; an older iOS has each tab's
// screen draw it (hooks/useServerChipRoom.ts). The bar never shrinks on
// a scroll: the slot would shrink into it, and the chip with it.
// In a call the call bar takes the chip's place, and has no drawing for
// the slot yet: the slot is emptied and each tab's screen draws the bar
// floating over the tab bar (components/TabRowOverlay.tsx).
// The tab a server opens on when nothing in the URL names one, as when
// the switcher swaps a server in: Spaces, which lives in its own folder
// as a stack, so the tabs can't tell it is the first by its name.
export const unstable_settings = { anchor: "(spaces)" };

export default function TabsLayout() {
  const theme = useTheme();
  // Each tab's native container, painted the theme's surface, so a tab
  // opened for the first time doesn't flash the system background before
  // its screen draws.
  const content = { backgroundColor: theme.surface };
  const alerting = useActivityBadge();
  const { messages: unread } = useAlerts();
  const chip = useTabRow() === "chip" && serverChipPlace === "slot";

  return (
    <NativeTabs tintColor={theme.accent} badgeBackgroundColor={theme.danger} minimizeBehavior="never">
      {chip && (
        <NativeTabs.BottomAccessory>
          <ServerChipSlot />
        </NativeTabs.BottomAccessory>
      )}
      <NativeTabs.Trigger name="(spaces)" testID="tab-spaces" contentStyle={content}>
        <NativeTabs.Trigger.Label>Spaces</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: "square.grid.2x2", selected: "square.grid.2x2.fill" }}
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="activity" testID="tab-activity" contentStyle={content}>
        <NativeTabs.Trigger.Label>Activity</NativeTabs.Trigger.Label>
        {/* New thread replies alone (no number) are a dot, and the
            system's badge can't be one (always badge-sized, in the bar's
            one badge colour): the bell with a dot instead, drawn as the
            bar draws every icon, in its tint, dot included. */}
        <NativeTabs.Trigger.Icon
          sf={
            alerting === "dot"
              ? { default: "bell.badge", selected: "bell.badge.fill" }
              : { default: "bell", selected: "bell.fill" }
          }
        />
        {/* Left out at none: `hidden` still draws a "0". */}
        {typeof alerting === "number" && <NativeTabs.Trigger.Badge>{badgeCount(alerting)}</NativeTabs.Trigger.Badge>}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="messages" testID="tab-messages" contentStyle={content}>
        <NativeTabs.Trigger.Label>Messages</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "bubble.left", selected: "bubble.left.fill" }} />
        {unread > 0 && <NativeTabs.Trigger.Badge>{badgeCount(unread)}</NativeTabs.Trigger.Badge>}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="you" testID="tab-you" contentStyle={content}>
        <NativeTabs.Trigger.Label>You</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "person", selected: "person.fill" }} />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
