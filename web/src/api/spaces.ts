import { canCreateSpace } from "../core/permissions";
import { useInstanceStatus, useMyPermissions, useSpaces } from "./queries";

// Mirrors cleanSpaceName on the server, which has the last word.
export const MAX_SPACE_NAME = 50;

// Whether the signed-in person is offered creating a space. The server
// has the last word.
export function useCanCreateSpace(): boolean {
  const { data: permissions } = useMyPermissions();
  const { data: status } = useInstanceStatus();
  const { data: spaces } = useSpaces();
  return canCreateSpace(permissions, status?.spaceCreation, spaces);
}
