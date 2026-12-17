import { useChannels, useSpaces } from "../../api/queries";
import { ChannelName } from "../../components/ChannelName";

// A card's channel and, where there is more than one space, its space.
export function Place({
  spaceId,
  channelId,
}: {
  spaceId: string;
  channelId: string;
}) {
  const { data: spaces } = useSpaces();
  const { data: channels } = useChannels(spaceId);
  const space = spaces?.find((s) => s.id === spaceId);
  const channel = channels?.find((c) => c.id === channelId);
  return (
    <>
      {channel ? <ChannelName channel={channel} /> : "…"}
      {space && (spaces?.length ?? 0) > 1 && ` · ${space.name}`}
    </>
  );
}
