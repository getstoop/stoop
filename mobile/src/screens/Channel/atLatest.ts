import { PixelRatio, Platform } from "react-native";

// How far from the bottom edge the reader still counts as at the newest
// message, in a channel or a thread: the list follows a new row from this
// near, and the jump back shows from further. Android compares the list's
// threshold with its scroll position in pixels, not points as iOS does,
// so it is given the same distance in pixels: otherwise it would follow
// only from much nearer, and a row that arrived in between would be taken
// as seen while out of sight.
export const AT_LATEST = 80;
export const FOLLOWS_WITHIN = Platform.OS === "android" ? PixelRatio.getPixelSizeForLayoutSize(AT_LATEST) : AT_LATEST;
