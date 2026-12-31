import { Alert, Linking } from "react-native";

// The app's page in the system's settings, where a permission refused is
// allowed. A phone that cannot open it says so.
export const openSettings = () => void Linking.openSettings().catch(() => Alert.alert("Couldn't open Settings."));
