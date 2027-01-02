import { useEffect, useState } from "react";
import { sessionToken } from "../../api/servers";
import { loadSpaceCreation, type SpaceCreation } from "../../api/spaces";
import type { SavedServer } from "../../servers";

// What decides whether creating a space is offered, loaded as the sheet
// opens (when `wanted`): null until all of it is known, and for good if
// any of it can't be loaded, which leaves the offer out.
export function useSpaceCreation({ id, origin }: SavedServer, wanted: boolean): SpaceCreation | null {
  const [creation, setCreation] = useState<SpaceCreation | null>(null);
  useEffect(() => {
    if (!wanted) return;
    const controller = new AbortController();
    const load = async () => {
      const token = await sessionToken(id);
      if (!token) return;
      const loaded = await loadSpaceCreation(origin, token, controller.signal);
      if (!controller.signal.aborted) setCreation(loaded);
    };
    load().catch(() => {});
    return () => controller.abort();
  }, [id, origin, wanted]);
  return creation;
}
