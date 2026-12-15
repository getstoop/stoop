import { BOT_MAY_LABEL, botMayValue } from "../../core/botAccess";
import type { BotSpaceAccess } from "../../gen/stoop/integrations/v1/bot_pb";

// Under a space on a bot's profile, for that space's admins and owner:
// what its tokens there let it do.
export function BotAccess({
  access,
  spaceName,
}: {
  access: BotSpaceAccess;
  spaceName: string;
}) {
  return (
    <dl className="bot-access">
      <dt className="muted">{BOT_MAY_LABEL}</dt>
      <dd>{botMayValue(access.permissions, spaceName)}</dd>
    </dl>
  );
}
