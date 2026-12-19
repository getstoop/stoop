import { Alert } from "react-native";

// The system's second ask before the account on a server is deleted.
export function confirmDelete(server: { name: string }, onDelete: () => void) {
  Alert.alert(`Delete your account on ${server.name}?`, "This can't be undone.", [
    { text: "Keep my account", style: "cancel" },
    { text: "Delete", style: "destructive", onPress: onDelete },
  ]);
}
