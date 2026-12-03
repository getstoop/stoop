import { lockAsync, OrientationLock } from "expo-screen-orientation";
import { useEffect } from "react";

// Lets one screen turn with the phone: the function it returns frees
// the screen to turn, and the screen is held upright again when the
// component that called this unmounts, whatever took it away.
// Everything else in the app stays upright (mobile/README.md → Voice):
// app.json says so, which is what a cold start and every other screen
// go by, and this is the one place that says otherwise.
//
// A modal calls the function from onShow, not as it mounts: iOS turns a
// screen to the way the phone is already held only when asked once the
// modal is up. Asked while it is still arriving, a share opened with
// the phone sideways stayed upright until the phone was turned again.
export function useTurnsWithPhone(): () => void {
  useEffect(() => holdUpright, []);
  return letTurn;
}

// DEFAULT is both ways sideways and not upside down, and leaves the
// phone's own rotation lock in charge.
function letTurn() {
  void lockAsync(OrientationLock.DEFAULT).catch(ignore);
}

function holdUpright() {
  void lockAsync(OrientationLock.PORTRAIT_UP).catch(ignore);
}

// A phone that refuses is a screen that stays as it was.
function ignore() {}
