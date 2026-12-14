import { botState } from "../../api/integrations";
import type { Bot } from "../../gen/stoop/integrations/v1/bot_pb";

// Whether a bot runs, in the server admin's words: a stopped one says
// why, since it comes back on its own when its owner does.
export function BotStateCell({
  bot,
}: {
  bot: Pick<Bot, "deactivatedAt" | "stopped">;
}) {
  switch (botState(bot)) {
    case "deactivated":
      return <span className="muted">Deactivated</span>;
    case "stopped":
      return (
        <>
          <span className="dt-state off">Stopped</span>
          <span className="dt-subline dt-state-reason">
            This bot's owner is deactivated
          </span>
        </>
      );
    default:
      return <span className="dt-state">Active</span>;
  }
}
