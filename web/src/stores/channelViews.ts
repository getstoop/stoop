import { create } from "zustand";
import type { Viewing } from "../gen/stoop/realtime/v1/realtime_pb";

type Views = {
  byUser: Record<string, Viewing>;
  replace: (views: Viewing[]) => void;
  forgetSpace: (spaceId: string) => void;
  changed: (view: Viewing) => void;
};

// This is live state only. A delayed departure from an earlier space
// must not clear the newer location.
export const useChannelViews = create<Views>((set) => ({
  byUser: {},
  replace: (views) =>
    set({ byUser: Object.fromEntries(views.map((v) => [v.userId, v])) }),
  forgetSpace: (spaceId) =>
    set(({ byUser }) => ({
      byUser: Object.fromEntries(
        Object.entries(byUser).filter(([, v]) => v.spaceId !== spaceId),
      ),
    })),
  changed: (view) =>
    set(({ byUser }) => {
      if (view.channelId) return { byUser: { ...byUser, [view.userId]: view } };
      if (byUser[view.userId]?.spaceId !== view.spaceId) return { byUser };
      const next = { ...byUser };
      delete next[view.userId];
      return { byUser: next };
    }),
}));
