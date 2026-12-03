import { useEffect, useState } from "react";
import { listPinnedMessages } from "../../api/pins";
import { PinIcon } from "../../components/Icons";
import { useTheme } from "../../theme";
import TitleMenuRow from "./TitleMenuRow";
import { pinnedRowLabel } from "./titleMenuRules";

// The channel's title menu's Pinned messages row (ChannelTitleMenu,
// TitleMenuRow): a pin, the words, how many the channel keeps, and a
// chevron, since it leaves for the channel's Pinned messages screen
// (screens/Pins). Nothing the channel's screen holds says how many, so
// the row is drawn without the number, which is asked for as the menu
// opens and shown when the list answers (none if it doesn't): the card
// never waits for it, and the row is the same height either way.
export default function PinnedRow({
  origin,
  token,
  channelId,
  disabled,
  onPress,
}: {
  origin: string;
  token: string;
  channelId: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  const [count, setCount] = useState<number>();
  useEffect(() => {
    let left = false;
    listPinnedMessages(origin, token, channelId).then(
      (pins) => {
        if (!left) setCount(pins.length);
      },
      () => {},
    );
    return () => {
      left = true;
    };
  }, [origin, token, channelId]);
  return (
    <TitleMenuRow
      icon={<PinIcon color={theme.textMuted} size={22} />}
      words="Pinned messages"
      count={count}
      label={pinnedRowLabel(count)}
      disabled={disabled}
      onPress={onPress}
      testID="title-menu-pins"
    />
  );
}
