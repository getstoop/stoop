import { useAllChannels } from "../../api/channelPeople";
import {
  BOT_MAY_LABEL,
  BOT_POSTS_INTO_LABEL,
  botMayValue,
  botPostsIntoValue,
} from "../../core/botAccess";
import type { BotSpaceAccess } from "../../gen/stoop/integrations/v1/bot_pb";

// Under a space on a bot's profile, for that space's admins and owner:
// what its tokens there let it do, and where its webhooks post.
export function BotAccess({
  access,
  spaceName,
}: {
  access: BotSpaceAccess;
  spaceName: string;
}) {
  const { data: channels } = useAllChannels(
    access.spaceId,
    access.webhooks.length > 0,
  );
  const channelName = (id: string) =>
    channels?.find((c) => c.channel?.id === id)?.channel;
  return (
    <dl className="bot-access">
      <dt className="muted">{BOT_MAY_LABEL}</dt>
      <dd>{botMayValue(access.permissions, spaceName)}</dd>
      {access.webhooks.length > 0 && (
        <>
          <dt className="muted">{BOT_POSTS_INTO_LABEL}</dt>
          <dd>{botPostsIntoValue(access.webhooks, channelName)}</dd>
        </>
      )}
    </dl>
  );
}
