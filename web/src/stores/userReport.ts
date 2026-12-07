import { create } from "zustand";

// The person whose report dialog is open, if any. The dialog is
// rendered at the root (components/UserReportHost.tsx), so the user card
// can close itself and leave it standing.
interface UserReportState {
  userId: string | null;
  open: (userId: string) => void;
  close: () => void;
}

export const useUserReportStore = create<UserReportState>((set) => ({
  userId: null,
  open: (userId) => set({ userId }),
  close: () => set({ userId: null }),
}));
