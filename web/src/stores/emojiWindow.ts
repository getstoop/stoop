import { create } from "zustand";

// Whether the Emoji window is open. It is rendered at the root
// (components/EmojiWindowHost.tsx), so the emoji picker can close
// itself and leave it standing.
interface EmojiWindowState {
  open: boolean;
  show: () => void;
  close: () => void;
}

export const useEmojiWindowStore = create<EmojiWindowState>((set) => ({
  open: false,
  show: () => set({ open: true }),
  close: () => set({ open: false }),
}));
