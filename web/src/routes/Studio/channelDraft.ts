import { useQuery, useQueryClient } from "@tanstack/react-query";
import { errorText } from "../../api/errors";
import { type Changes, type Snapshot, studioRequest } from "../../api/studio";
import type { Provider } from "../Channel/CreationModels";

type Stage = "build" | "edit" | "restoreDraft" | "repair" | "revise" | "import";
type PriorPreview = {
  draftId: string;
  guest?: boolean;
  elapsed?: number;
  imported?: boolean;
};
type ChannelDraft = {
  prompt?: string;
  note?: string;
  change?: string;
  previous?: PriorPreview[];
  imported?: boolean;
  action?: Stage;
  provider?: Provider;
  preview?: Snapshot;
  start?: number;
  elapsed?: number;
  error?: string;
  rewind?: boolean;
  restoring?: boolean;
  busy?: boolean;
  panel?: "edit" | "history";
};
const empty: ChannelDraft = {};

// Keep ongoing requests and private previews alive when navigating between
// channels. Never put trial data in the shared desktop cache.
export function useChannelDraft(spaceId: string, appId: string) {
  const cache = useQueryClient();
  const key = ["channel-draft", spaceId, appId];
  const { data: draft = empty } = useQuery<ChannelDraft>({
    queryKey: key,
    queryFn: async () => empty,
    enabled: false,
    gcTime: 30 * 60 * 1000,
  });
  function patch(p: ChannelDraft) {
    cache.setQueryData<ChannelDraft>(key, (old) => ({ ...old, ...p }));
  }
  function clear() {
    cache.setQueryData(key, empty);
  }
  async function stage(kind: Stage, extra?: Changes) {
    if (draft.busy) return;
    const parent =
      kind === "repair" || kind === "revise" ? draft.preview : undefined;
    const start = performance.now();
    patch({ start, action: kind, busy: true, error: "" });
    try {
      const preview = await studioRequest(spaceId, kind, {
        appId: appId === "new" ? undefined : appId,
        provider: draft.provider,
        input:
          kind === "edit" || kind === "build"
            ? draft.prompt?.trim()
            : undefined,
        draftId: parent?.draftId,
        guest: parent?.guest,
        ...extra,
      });
      patch({
        preview,
        change: "",
        imported: kind === "import",
        previous: parent
          ? [
              ...(draft.previous ?? []),
              {
                draftId: parent.draftId,
                guest: parent.guest,
                elapsed: draft.elapsed,
                imported: draft.imported,
              },
            ].slice(-5)
          : [],
        restoring: kind === "restoreDraft",
        rewind: extra?.control === "rewind",
        elapsed: Math.round((performance.now() - start) / 1000),
        busy: false,
        start: undefined,
        action: undefined,
      });
    } catch (e) {
      patch({
        error: errorText(e),
        busy: false,
        start: undefined,
        action: undefined,
      });
    }
  }
  async function undo() {
    const prior = draft.previous?.at(-1);
    if (!prior || draft.busy) return;
    patch({ busy: true, error: "" });
    try {
      const preview = await studioRequest(spaceId, "trial", {
        draftId: prior.draftId,
        guest: prior.guest,
      });
      patch({
        preview,
        previous: draft.previous?.slice(0, -1),
        change: "",
        imported: prior.imported,
        elapsed: prior.elapsed,
        busy: false,
      });
    } catch (e) {
      patch({ busy: false, error: errorText(e) });
    }
  }
  async function trial(fields: Changes) {
    const preview = draft.preview;
    if (!preview || draft.busy) return false;
    patch({ busy: true, error: "" });
    try {
      const result = await studioRequest(spaceId, "trial", {
        draftId: preview.draftId,
        guest: preview.guest,
        ...fields,
      });
      patch({ preview: result, busy: false });
      return true;
    } catch (e) {
      patch({ error: errorText(e), busy: false });
      return false;
    }
  }
  return { draft, patch, clear, stage, trial, undo };
}
