import { canCreateSpace } from "@stoop/core/permissions";
import { type Space, SpaceRole } from "@stoop/gen/stoop/chat/v1/space_pb";
import type { SpaceCreation } from "../../api/spaces";

// Whether Add a space offers creating one: to an account that may, once
// that is known, and only while the Invite link field is empty. All the
// sheet says about an invite (its card, a refusal, a join that is out)
// belongs to a link in the field, and under a dead invite's card the
// offer would read as the way to fix it.
export function offersCreate(creation: SpaceCreation | null, text: string): boolean {
  return (
    creation !== null && text === "" && canCreateSpace(creation.permissions, creation.policy, creation.spaces)
  );
}

// The space a create made though its answer never came: one the account
// owns now that wasn't among its spaces before.
export function createdSpace(before: readonly Space[], after: readonly Space[]): string | undefined {
  const known = new Set(before.map((space) => space.id));
  return after.find((space) => space.myRole === SpaceRole.OWNER && !known.has(space.id))?.id;
}
