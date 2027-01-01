import { File } from "expo-file-system";
import { Asset, requestPermissionsAsync } from "expo-media-library";
import { Platform } from "react-native";
import { libraryName } from "./fileNames";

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

// The downloaded file at `uri` put into the library as it is, under its
// own name where the library can take it (api/fileNames libraryName).
// Where it can't, a copy under one it can is made beside the download,
// and goes once it is in. A file already on its way in isn't added again:
// a save asked for twice while one download ran (the viewer closed and
// opened again) is one save, and the two don't meet over the copy.
export function addToPhotos(uri: string, contentType: string): Promise<void> {
  const going = inFlight.get(uri);
  if (going) return going;
  const adding = add(uri, contentType).finally(() => inFlight.delete(uri));
  inFlight.set(uri, adding);
  return adding;
}

const inFlight = new Map<string, Promise<void>>();

async function add(uri: string, contentType: string): Promise<void> {
  const file = new File(uri);
  const name = libraryName(file.name, contentType);
  if (name === file.name) {
    await Asset.create(uri);
    return;
  }
  const copy = new File(file.parentDirectory, name);
  if (copy.exists) copy.delete();
  try {
    await file.copy(copy);
    await Asset.create(copy.uri);
  } finally {
    if (copy.exists) copy.delete();
  }
}
