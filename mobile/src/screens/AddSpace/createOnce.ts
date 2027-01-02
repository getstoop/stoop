import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";
import { joinFailure } from "../../api/invites";
import type { CreateOutcome } from "../../api/spaces";
import { createdSpace } from "./createRules";

// Creates a space without making it twice. A create that gets no answer
// may still have made it, so the account's spaces are loaded to see.
// When they can't be loaded either (the phone lost its connection),
// `unsure` keeps that for the next try, which looks for the space first
// and creates only once it knows there is none.
export async function createOnce({
  create,
  load,
  before,
  unsure,
}: {
  create: () => Promise<CreateOutcome>;
  load: () => Promise<Space[]>;
  // The account's spaces as the sheet opened, to tell a new one by.
  before: readonly Space[];
  unsure: { current: boolean };
}): Promise<CreateOutcome> {
  // The space if it is there, null if it isn't, or why that isn't known.
  const look = async (): Promise<CreateOutcome | null> => {
    try {
      const spaceId = createdSpace(before, await load());
      unsure.current = false;
      return spaceId ? { kind: "created", spaceId } : null;
    } catch (err) {
      unsure.current = true;
      return joinFailure(err);
    }
  };
  if (unsure.current) {
    const found = await look();
    if (found) return found;
  }
  const outcome = await create();
  if (outcome.kind !== "unreachable") return outcome;
  return (await look()) ?? outcome;
}
