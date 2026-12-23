import { useLocalSearchParams } from "expo-router";
import VoiceRoom from "../../../../../../screens/VoiceRoom";
import { useCurrentServer } from "../../../../../../servers";

// ?focus= is the message to open the room's chat at, ?side=chat the chat
// with none, and ?focusAt= which ask that is, of a room already open.
export default function VoiceRoomRoute() {
  const { spaceId, channelId, focus, side, focusAt } = useLocalSearchParams<{
    spaceId: string;
    channelId: string;
    focus?: string;
    side?: string;
    focusAt?: string;
  }>();
  return (
    <VoiceRoom
      server={useCurrentServer()}
      spaceId={spaceId}
      channelId={channelId}
      focusId={focus}
      focusAt={focusAt}
      toChat={side === "chat"}
    />
  );
}
