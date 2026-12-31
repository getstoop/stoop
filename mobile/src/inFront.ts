import { AppState } from "react-native";
import { callService } from "../modules/stoop-call-service";

// Whether the app is in front, for what the background ends: a call's
// camera and the realtime sockets. On Android that is whether its
// activity is started (AppInFront.kt), since AppState there says
// "background" at every pause, a tap on a notification with the app in
// front included.
export function isInFront(): boolean {
  return callService ? callService.isInFront() : AppState.currentState === "active";
}

// Hears the app come to the front and go to the background. On iOS
// "inactive" is a moment between (the app switcher, a system sheet, the
// screen locking) and is neither.
export function onInFront(listener: (inFront: boolean) => void): { remove(): void } {
  if (callService) return callService.addListener("onInFront", (event) => listener(event.inFront));
  return AppState.addEventListener("change", (state) => {
    if (state === "active") listener(true);
    else if (state === "background") listener(false);
  });
}
