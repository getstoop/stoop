import { useRef } from "react";
import { BlockIcon, CopyIcon } from "../../components/Icons";
import MenuSheet, { type MenuSheetItem } from "../../components/MenuSheet";
import { useTheme } from "../../theme";

// The rest of what a profile offers. What is picked runs once the sheet
// has gone: on iOS an alert over a modal goes with it.
export default function ProfileMenu({
  blocked,
  onCopyMention,
  onBlock,
  onUnblock,
  onClose,
}: {
  // Undefined on the reader's own, or until it is known: no such item.
  blocked: boolean | undefined;
  onCopyMention: () => void;
  onBlock: () => void;
  onUnblock: () => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const picked = useRef<(() => void) | null>(null);
  const pick = (action: () => void) => () => {
    picked.current = action;
  };
  const items: MenuSheetItem[] = [
    { label: "Copy mention", icon: <CopyIcon color={theme.textMuted} size={22} />, onPress: pick(onCopyMention) },
  ];
  if (blocked !== undefined) {
    items.push({
      label: blocked ? "Unblock" : "Block",
      icon: <BlockIcon color={blocked ? theme.textMuted : theme.danger} size={22} />,
      onPress: pick(blocked ? onUnblock : onBlock),
    });
  }
  return (
    <MenuSheet
      label="Profile actions"
      closeTestID="profile-menu-close"
      items={items}
      onClose={() => {
        onClose();
        picked.current?.();
      }}
    />
  );
}
