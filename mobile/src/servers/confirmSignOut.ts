import { Alert } from "react-native";

// Asks before signing out of a server, which takes it and its drafts off
// this phone: the You tab's Sign out and the email step's.
export function confirmSignOut(server: { name: string }, signOut: () => void) {
  Alert.alert(`Sign out of ${server.name}?`, "You'll need to sign in again to come back to it on this phone.", [
    { text: "Cancel", style: "cancel" },
    { text: "Sign out", style: "destructive", onPress: signOut },
  ]);
}
