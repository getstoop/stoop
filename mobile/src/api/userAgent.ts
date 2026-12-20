import { Platform } from "react-native";
import { APP_VERSION } from "../appVersion";

// How the app names itself to a server, on its API and sign-in requests
// (api/fetch.ts). The server reads it at sign-in to tell the app's
// sessions from a browser's, as it does the desktop shell's
// Stoop-Desktop/<version> (identity.md → Sign-in from the phone app).
export const USER_AGENT = `Stoop-Mobile/${APP_VERSION} (${Platform.OS})`;
