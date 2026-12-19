import { ChevronIcon } from "../../components/Icons";
import { NewChip } from "../../components/NewChip";
import type { ActivityCard } from "../../gen/stoop/chat/v1/activity_pb";
import { chipOf } from "./cards";

// A card's chip (cards.ts chipOf): "N new", "@ · N new" or a stack's
// count, red when it is for the reader, with the stack's chevron.
export function ActivityChip({
  card,
  stacked = false,
}: {
  card: ActivityCard;
  stacked?: boolean;
}) {
  const chip = chipOf(card);
  if (!chip) return null;
  return (
    <NewChip
      at={chip.at}
      alert={chip.alert}
      className={stacked ? "activity-new stacked" : "activity-new"}
    >
      {chip.label}
      {stacked && <ChevronIcon />}
    </NewChip>
  );
}
