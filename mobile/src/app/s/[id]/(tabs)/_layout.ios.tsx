import { badgeCount } from "@stoop/core/unreads";
import { NativeTabs } from "expo-router/native-tabs";
import { useState } from "react";
import { useActivityBadge } from "../../../../activity/ActivityProvider";
import { markLabel } from "../../../../activity/feed";
import { useAlerts } from "../../../../alerts/AlertsProvider";
import { messagesTabLabel } from "../../../../alerts/store";
import DottedBellImage, { type DottedBell } from "../../../../components/DottedBellImage";
import ServerChipSlot from "../../../../components/ServerChipSlot";
import { serverChipPlace, useTabRow } from "../../../../hooks/useServerChipRoom";
import { useTheme } from "../../../../theme";

// On iOS the four tabs are the system's own tab bar (Liquid Glass from
// iOS 26), with SF Symbols for icons, as the native back button the
// pushed screens already have. Android keeps the drawn bar in
// _layout.tsx, with icons of its own. Activity's bell carries a small
// dot, red for something for you, the accent colour for a thread's new
// replies alone (src/activity), as Android's does, and Messages' badge
// the unread messages in your conversations (src/alerts), each hidden
// at none.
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
  // The dotted bell, as the tab at rest and as the open one, once each
  // is drawn in the colours wanted now; the plain bell until then, so
  // a dot of the last mark's colour never shows for this one.
  const [dotted, setDotted] = useState<DottedBell>();
  const [dottedOpen, setDottedOpen] = useState<DottedBell>();
  const dot = alerting === "alert" ? theme.danger : theme.accent;
  // The bar's own colour for a tab at rest.
  const resting = theme.scheme === "dark" ? "#ffffff" : "#000000";
  const drawn =
    alerting &&
    dotted?.color === resting &&
    dotted.dot === dot &&
    dottedOpen?.color === theme.accent &&
    dottedOpen.dot === dot;

  return (
    <>
      {alerting && (
        <DottedBellImage key={`${resting} ${dot}`} color={resting} dot={dot} filled={false} onImage={setDotted} />
      )}
      {alerting && (
        <DottedBellImage key={`open ${theme.accent} ${dot}`} color={theme.accent} dot={dot} filled onImage={setDottedOpen} />
      )}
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
        <NativeTabs.Trigger
          name="activity"
          testID="tab-activity"
          // The dot said, as web's rail says it.
          accessibilityLabel={markLabel("Activity", alerting)}
          contentStyle={content}
        >
          <NativeTabs.Trigger.Label>Activity</NativeTabs.Trigger.Label>
          {/* The dot is part of the icon, an image in its own colours:
              the system's badge can't be that dot (it is always
              badge-sized and in the bar's one badge colour), and the bar
              draws a symbol in one tint, dot and all. */}
          {drawn ? (
            <NativeTabs.Trigger.Icon
              src={{ default: dotted.image, selected: dottedOpen.image }}
              renderingMode="original"
            />
          ) : (
            <NativeTabs.Trigger.Icon sf={{ default: "bell", selected: "bell.fill" }} />
          )}
        </NativeTabs.Trigger>
        <NativeTabs.Trigger
          name="messages"
          testID="tab-messages"
          accessibilityLabel={messagesTabLabel(unread)}
          contentStyle={content}
        >
          <NativeTabs.Trigger.Label>Messages</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={{ default: "bubble.left", selected: "bubble.left.fill" }} />
          {unread > 0 && <NativeTabs.Trigger.Badge>{badgeCount(unread)}</NativeTabs.Trigger.Badge>}
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="you" testID="tab-you" contentStyle={content}>
          <NativeTabs.Trigger.Label>You</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={{ default: "person", selected: "person.fill" }} />
        </NativeTabs.Trigger>
      </NativeTabs>
    </>
  );
}
