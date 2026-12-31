import { requireOptionalNativeModule } from "expo";
import { AppRegistry } from "react-native";

type Native = {
  // The person pressed Leave on the notification, or the service can't
  // run: the call is to be left.
  addListener(event: "onLeave", listener: () => void): { remove(): void };
  // The app came to the front or went to the background (AppInFront.kt),
  // with a call or without. src/inFront.ts reads both for either platform.
  addListener(event: "onInFront", listener: (event: { inFront: boolean }) => void): { remove(): void };
  isInFront(): boolean;
  // What the notification says under "In a call", and the link a tap on
  // it opens: now, if the service runs, and else once it does.
  describe(text: string, link: string): Promise<void>;
  // Starts the service, with the app in front and the microphone allowed.
  // Rejects when it can't be started. Each start is followed by one stop,
  // also one that rejected.
  start(): Promise<void>;
  stop(): Promise<void>;
};

// Android's foreground service for a voice call (CallService.kt), which
// keeps the call going while the app is not in front. The module is
// built for Android alone, and this is null on iOS, where the audio
// background mode does that (app.json).
export const callService = requireOptionalNativeModule<Native>("StoopCallService");

// The headless task the service runs for as long as it does. It has
// nothing to do and never ends by itself: that one is running is what
// has React Native go on firing timers with the app in the background.
if (callService) AppRegistry.registerHeadlessTask("StoopCall", () => () => new Promise(() => {}));
