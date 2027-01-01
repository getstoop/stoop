import { Asset, requestPermissionsAsync } from "expo-media-library";
import { Platform } from "react-native";

// The phone's photo library, which the app only ever adds to: it never
// reads what is there. iOS asks the first time, for adding alone.
// Android 11 and later let an app add a file of its own with no
// permission, so nothing is asked; asking there would show a storage
// prompt on 11 and 12 for nothing. Android 10 and earlier ask for
// storage.

const ANDROID_11 = 30;

// Whether the app may add to the library, asking when it hasn't yet.
export async function mayAddPhotos(): Promise<boolean> {
  if (Platform.OS === "android" && Number(Platform.Version) >= ANDROID_11) return true;
  const { granted } = await requestPermissionsAsync(true);
  return granted;
}

// The file at `uri` copied into the library as it is, under its own name.
export async function addToPhotos(uri: string): Promise<void> {
  await Asset.create(uri);
}
