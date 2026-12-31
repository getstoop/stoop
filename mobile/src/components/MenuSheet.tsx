import type { ReactNode } from "react";
import type { SharedValue } from "react-native-reanimated";
import { Pressable, StyleSheet, Text } from "react-native";
import { type Theme, tokens, useTheme } from "../theme";
import { CheckIcon } from "./Icons";
import Sheet from "./Sheet";

// The menu a long press on a row opens (a conversation's, a channel's):
// the row drawn once more as a card, and a sheet (Sheet) of items under
// it. Picking an item runs it and closes the sheet; a disabled one is
// drawn dimmed, takes no press and is announced as disabled. A tap on
// the scrim, a swipe down or Android's back closes it with nothing.
// It is also the sheet of a choice among a few (a call's outputs): no
// card, and the item that is the choice now checked and announced as
// selected. An item that can't be taken back (leaving a space) wears
// the danger colour, its icon the caller's to match.

export type MenuSheetItem = {
  label: string;
  icon: ReactNode;
  onPress?: () => void;
  disabled?: boolean;
  danger?: boolean;
  // In a list to choose one of: whether this is the one chosen now.
  selected?: boolean;
  // For the flows.
  testID?: string;
  // Picking it leaves the sheet up, for the `instead` sheet it opens.
  stays?: boolean;
};

export default function MenuSheet({
  label,
  closeTestID,
  card,
  items,
  instead,
  afterDismissed = false,
  onClose,
}: {
  // What a screen reader calls the sheet.
  label: string;
  // The scrim's, for the flows.
  closeTestID: string;
  card?: ReactNode;
  items: MenuSheetItem[];
  // Another sheet in the menu's place, under the same scrim (Sheet).
  instead?: { render: (shown: SharedValue<number>) => ReactNode; dismiss: () => void };
  // onClose waits on iOS until the modal has gone, for an item that
  // presents a modal of its own after it (Sheet).
  afterDismissed?: boolean;
  onClose: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);

  return (
    <Sheet
      label={label}
      menu
      closeTestID={closeTestID}
      card={card}
      instead={instead}
      afterDismissed={afterDismissed}
      onClose={onClose}
    >
      {({ dismiss, closing }) =>
        items.map((item) => (
          <Pressable
            key={item.label}
            accessibilityRole="menuitem"
            accessibilityLabel={item.label}
            accessibilityState={item.selected === undefined ? undefined : { selected: item.selected }}
            disabled={item.disabled}
            testID={item.testID}
            onPress={() => {
              if (closing()) return;
              item.onPress?.();
              if (!item.stays) dismiss();
            }}
            style={({ pressed }) => [styles.item, item.disabled && styles.disabled, pressed && styles.pressed]}
          >
            {item.icon}
            <Text style={[styles.label, item.danger && styles.danger]}>{item.label}</Text>
            {item.selected && <CheckIcon color={theme.accent} size={20} />}
          </Pressable>
        ))
      }
    </Sheet>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    item: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      minHeight: 52,
      paddingHorizontal: 12,
      borderRadius: tokens.radiusMd,
    },
    disabled: {
      opacity: tokens.disabled,
    },
    pressed: {
      backgroundColor: theme.hover,
    },
    label: {
      flex: 1,
      color: theme.text,
      fontSize: 16,
    },
    danger: {
      color: theme.danger,
    },
  });
}
