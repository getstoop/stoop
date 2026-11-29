import { File } from "expo-file-system";

// A recording's file in the app's cache (expo-audio writes it there):
// the app's own to delete once its clip is sent, removed or dropped. The
// copies the pickers make are the system's, and are left to it.

// Its size in bytes, or nothing when it can't be read.
export function recordingSize(uri: string): number | undefined {
  try {
    const file = new File(uri);
    return file.exists ? file.size : undefined;
  } catch {
    return undefined;
  }
}

export function deleteRecording(uri: string) {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Already gone, or the system's to clear with the cache.
  }
}

export function deleteRecordings(uris: readonly string[]) {
  for (const uri of uris) deleteRecording(uri);
}
