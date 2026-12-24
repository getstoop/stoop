import { Code, ConnectError } from "@connectrpc/connect";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  acceptsConcurrentActions,
  canRetryDispatch,
} from "../core/studioActions";
import type { Asset } from "../core/studioMedia";
import { chatClient } from "./clients";
import { useInstanceStatus } from "./queries";

export type AppClient = {
  capabilities?: string[];
  version: string;
  html: string;
  css: string;
  js: string;
  me: string;
  people: string[];
  state: Record<string, unknown>;
};
export type AppFixtures = {
  version: string;
  states: AppClient["state"][];
  events: { actor: number; type: string; ui?: unknown[] }[];
  previous: number;
};
export type AppVersion = {
  revision: number;
  title: string;
  by: string;
  saved: string;
};
export async function getAppHistory(
  spaceId: string,
  appId: string,
): Promise<AppVersion[]> {
  const r = await chatClient.studio({ spaceId, appId, operation: "history" });
  return JSON.parse(r.desktopJson);
}
export async function getAppFixtures(
  spaceId: string,
  draftId: string,
): Promise<AppFixtures> {
  const r = await chatClient.studio({ spaceId, draftId, operation: "verify" });
  return JSON.parse(r.desktopJson);
}
export type Frame = {
  x: number;
  y: number;
  w: number;
  h: number;
  hidden: boolean;
};
export type Part = {
  type: string;
  id?: string;
  label?: string;
  value?: string;
  columns?: number;
  cells?: string[];
  count?: number;
  active?: boolean;
};
export type Activity = Frame & {
  app?: AppClient;
  githubRepo?: string;
  chatId?: string;
  id: string;
  title: string;
  view: Part[];
  revision: number;
  by?: string;
  canRestore?: boolean;
};
export type Design = {
  theme: string;
  home: string;
  label: string;
  frames: Record<string, Frame>;
};
export type Desktop = Omit<Design, "frames"> & {
  layout: number;
  designer: string;
  windows: Activity[];
};
export type Snapshot = {
  desk?: Desktop;
  revision: number;
  draftId: string;
  guest?: boolean;
};
export type Operation =
  | "get"
  | "start"
  | "arrange"
  | "githubRepo"
  | "play"
  | "trial"
  | "describe"
  | "edit"
  | "add"
  | "build"
  | "repair"
  | "revise"
  | "import"
  | "restoreDraft"
  | "publish"
  | "restore"
  | "cursor";
export type Changes = {
  provider?: "" | "openai";
  guest?: boolean;
  appId?: string;
  control?: string;
  input?: string;
  revision?: number;
  draftId?: string;
};
export function designOf(d: Desktop): Design {
  const frames = Object.fromEntries(
    d.windows.map(({ id, x, y, w, h, hidden }) => [id, { x, y, w, h, hidden }]),
  );
  return { theme: d.theme, home: d.home, label: d.label, frames };
}
export const studioKey = (spaceId: string) => ["studio", spaceId] as const;
export async function studioRequest(
  spaceId: string,
  operation: Operation,
  changes?: Changes,
  signal?: AbortSignal,
): Promise<Snapshot> {
  const r = await chatClient.studio(
    { spaceId, operation, ...changes },
    {
      signal,
      timeoutMs: [
        "add",
        "build",
        "edit",
        "describe",
        "repair",
        "revise",
      ].includes(operation)
        ? 450000
        : 12000,
    },
  );
  return {
    desk: r.desktopJson ? JSON.parse(r.desktopJson) : undefined,
    revision: r.revision,
    draftId: r.draftId,
    guest: changes?.guest,
  };
}
export async function previewSource(
  spaceId: string,
  draftId: string,
): Promise<string> {
  const { desktopJson } = await chatClient.studio({
    spaceId,
    draftId,
    operation: "inspect",
  });
  return JSON.parse(desktopJson).source;
}
export function useDesktop(spaceId: string) {
  const { data: status } = useInstanceStatus();
  const client = useQueryClient();
  const key = studioKey(spaceId);
  const query = useQuery({
    queryKey: key,
    enabled: !!status?.creationModel && !!spaceId,
    queryFn: ({ signal }) => studioRequest(spaceId, "get", {}, signal),
    staleTime: 30000,
    retry: false,
    structuralSharing: (a, b) =>
      (a as Snapshot)?.revision > (b as Snapshot).revision ? a : b,
  });
  const save = async (operation: Operation, changes?: Changes) => {
    const before = client.getQueryData<Snapshot>(key);
    try {
      let result: Snapshot;
      try {
        result = await studioRequest(spaceId, operation, changes);
      } catch (err) {
        // A compare-and-swap conflict means this action was never applied.
        // Let concurrent players respond to the same cue. Never retry a
        // network failure (ambiguous commit), or cross a round boundary.
        if (
          operation !== "play" ||
          changes?.control !== "dispatch" ||
          !(err instanceof ConnectError) ||
          err.code !== Code.Aborted
        )
          throw err;
        const current = before?.desk?.windows.find(
          (w) => w.id === changes.appId,
        );
        if (
          !current ||
          current.revision !== changes.revision ||
          !current.app ||
          !acceptsConcurrentActions(current.app)
        )
          throw err;
        const fresh = await studioRequest(spaceId, "get");
        const latest = fresh.desk?.windows.find((w) => w.id === changes.appId);
        if (
          !latest ||
          latest.githubRepo !== current.githubRepo ||
          !canRetryDispatch(current.app, latest.app)
        )
          throw err;
        result = await studioRequest(spaceId, operation, {
          ...changes,
          revision: latest.revision,
        });
      }
      if (
        operation === "publish" ||
        operation === "start" ||
        operation === "restore"
      ) {
        void client.invalidateQueries({ queryKey: ["channels", spaceId] });
      }
      client.setQueryData<Snapshot>(key, (old) =>
        old && old.revision > result.revision ? old : result,
      );
      return result;
    } catch (e) {
      void client.invalidateQueries({ queryKey: key });
      throw e;
    }
  };
  return {
    desk: query.data?.desk,
    enabled: !!status?.creationModel,
    loading: !status || query.isLoading,
    error: query.error,
    save,
  };
}

type Inventory = {
  capabilities: { id: string; label: string; description: string }[];
  assets: Asset[];
};
export function useStudioInventory(spaceId?: string) {
  return useQuery({
    queryKey: ["studio-inventory", spaceId],
    enabled: !!spaceId,
    staleTime: 300000,
    queryFn: async (): Promise<Inventory> => {
      const r = await chatClient.studio({ spaceId, operation: "capabilities" });
      return JSON.parse(r.desktopJson);
    },
  });
}

export function useRoomClock(spaceId?: string) {
  return useQuery({
    queryKey: ["studio-time", spaceId],
    enabled: !!spaceId,
    staleTime: 30000,
    refetchInterval: 60000,
    queryFn: async () => {
      // Estimate server time at the midpoint of the shortest round trip.
      const samples = [];
      for (let i = 0; i < 2; i++) {
        const start = Date.now();
        const r = await chatClient.studio({ spaceId, operation: "time" });
        const ms = Date.now() - start;
        samples.push({
          ms,
          offset: JSON.parse(r.desktopJson).now - start - ms / 2,
        });
      }
      return samples.sort((a, b) => a.ms - b.ms)[0].offset;
    },
  });
}

export type GitHubFeed = {
  repo: string;
  fetchedAt: number;
  issues: {
    number: number;
    title: string;
    author: string;
    labels: string[];
    comments: number;
    updatedAt: string;
    excerpt: string;
  }[];
};

export function useGitHubIssues(spaceId: string, appId: string, repo?: string) {
  return useQuery({
    queryKey: ["studio-github", spaceId, appId, repo],
    enabled: !!repo,
    staleTime: 120000,
    refetchInterval: 125000,
    retry: false,
    queryFn: async ({ signal }): Promise<GitHubFeed> => {
      const r = await chatClient.studio(
        { spaceId, appId, operation: "githubIssues", input: repo },
        { signal, timeoutMs: 11000 },
      );
      return JSON.parse(r.desktopJson);
    },
  });
}
