import type { ReactNode } from "react";
import { View } from "react-native";
import { PencilIcon } from "../../components/Icons";
import MenuSheet from "../../components/MenuSheet";
import { useTheme } from "../../theme";

// The menu a long press on one of the reader's own rows opens on the
// Events screen: the row drawn once more over a sheet (MenuSheet) with
// its one action, Edit event. The form is a modal of its own, which iOS
// would not present over one being dismissed, so the screen opens it
// once this sheet has gone (`afterDismissed`).
export default function EventRowMenu({
  row,
  onEdit,
  onClose,
}: {
  // The row as the list draws it, shown above the sheet, taking no press.
  row: ReactNode;
  onEdit: () => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  return (
    <MenuSheet
      label="Event actions"
      closeTestID="event-row-menu-close"
      afterDismissed
      card={<View pointerEvents="none">{row}</View>}
      items={[
        {
          label: "Edit event",
          icon: <PencilIcon color={theme.textMuted} />,
          testID: "event-row-menu-edit",
          onPress: onEdit,
        },
      ]}
      onClose={onClose}
    />
  );
}
