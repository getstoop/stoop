import { useAllChannels } from "../../api/channelPeople";
import { channelNameText } from "../../api/channels";
import { botMayText } from "../../core/botPermissions";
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
  const channelName = (id: string) => {
    const channel = channels?.find((c) => c.channel?.id === id)?.channel;
    return channel ? channelNameText(channel) : "a channel";
  };
  const may = botMayText(access.permissions);
  return (
    <dl className="bot-access">
      <dt className="muted">It may</dt>
      <dd>{may || `Nothing yet. It has no token for ${spaceName}.`}</dd>
      {access.webhooks.length > 0 && (
        <>
          <dt className="muted">Posts into</dt>
          <dd>
            {access.webhooks
              .map(
                (hook) =>
                  `${channelName(hook.channelId)}, through the webhook “${hook.name}”`,
              )
              .join("; ")}
          </dd>
        </>
      )}
    </dl>
  );
}
