import { PeopleIcon } from "../../../components/Icons";
import type { Channel } from "../../../gen/stoop/chat/v1/channel_pb";

// Who will see the event: the whole space for a public channel, the
// channel's members for a private one. Read from the channel, as the
// server reads it each time.
export function WhoSees({
  spaceName,
  channel,
}: {
  spaceName: string | undefined;
  channel: Channel | undefined;
}) {
  if (!channel) return null;
  return (
    <p className="hint event-form-audience">
      <PeopleIcon />
      <span>
        {channel.private
          ? `Only members of #${channel.name} can see this event, because it is a private channel.`
          : `Everyone in ${spaceName || "this space"} can see this event, because #${channel.name} is a public channel.`}
      </span>
    </p>
  );
}
