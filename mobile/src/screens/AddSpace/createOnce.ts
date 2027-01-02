import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";
import { joinFailure } from "../../api/invites";
import type { CreateOutcome } from "../../api/spaces";
import { createdSpace } from "./createRules";

// Creates a space, taking care not to make it twice. A create that gets
// no answer may still have made it, so the account's spaces are loaded
// to see. `unsure` keeps that there was no answer for the next try, which
// looks again before it creates: the list may not have loaded either (the
// phone lost its connection), or the space may have been made since.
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
      return spaceId ? { kind: "created", spaceId } : null;
    } catch (err) {
      return joinFailure(err);
    }
  };
  if (unsure.current) {
    const found = await look();
    if (found) return found;
  }
  const outcome = await create();
  unsure.current = outcome.kind === "unreachable";
  if (!unsure.current) return outcome;
  return (await look()) ?? outcome;
}
