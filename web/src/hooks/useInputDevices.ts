import { useEffect, useState } from "react";
import { type DeviceKind, listDevices } from "../api/voice";

// The cameras or microphones on offer to a clip recorder, outside any
// voice room (inside one it is useDevices): listed while enabled, again
// whenever `listedFor` changes (a device just opened gives the list its
// names), and whenever one is plugged in or unplugged. Listing never
// asks for permission: the recorder does the asking, and before it has
// been given the browser lists nothing that can be picked.
export function useInputDevices(
  kind: DeviceKind,
  enabled = true,
  listedFor?: unknown,
): MediaDeviceInfo[] {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: listedFor is only a reason to list again
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const refresh = () => {
      listDevices(kind, false)
        .then((list) => {
          // Without permission a device comes with no id to ask for.
          if (!cancelled) setDevices(list.filter((device) => device.deviceId));
        })
        .catch(() => {});
    };
    refresh();
    navigator.mediaDevices?.addEventListener("devicechange", refresh);
    return () => {
      cancelled = true;
      navigator.mediaDevices?.removeEventListener("devicechange", refresh);
    };
  }, [kind, enabled, listedFor]);
  return devices;
}
