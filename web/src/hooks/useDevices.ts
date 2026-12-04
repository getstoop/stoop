import { useEffect, useState } from "react";
import {
  activeDevice,
  type DeviceKind,
  listDevices,
  onDevicesChanged,
} from "../api/voice";

// The devices of one kind on offer while enabled, and the one in use.
// Listed when enabled, again whenever the browser reports a change, so a
// headset plugged in mid-call is offered and one unplugged is no longer
// shown as the one in use, and again whenever `listedFor` changes: a
// camera just opened gives the list its names.
//
// Cameras are listed as the browser has them, without asking: whoever
// opens the camera (the call, the device menu's preview) asks, and
// until then a camera has no id to choose it by, so none is listed.
// `listed` says the first listing has landed.
//
// `current` is the one in use, or the first when LiveKit's is not in
// the list (the browser's default input goes by its own id).
export function useDevices(
  kind: DeviceKind,
  enabled: boolean,
  listedFor?: unknown,
) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [active, setActive] = useState<string | undefined>();
  const [listed, setListed] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: listedFor is only a reason to list again
  useEffect(() => {
    if (!enabled) {
      setDevices([]);
      setListed(false);
      return;
    }
    let cancelled = false;
    const refresh = () => {
      listDevices(kind, kind !== "videoinput")
        .then((list) => {
          if (cancelled) return;
          setDevices(list.filter((device) => device.deviceId));
          setActive(activeDevice(kind));
          setListed(true);
        })
        .catch(() => {});
    };
    refresh();
    const stop = onDevicesChanged(refresh);
    return () => {
      cancelled = true;
      stop();
    };
  }, [kind, enabled, listedFor]);
  const current =
    devices.find((device) => device.deviceId === active) ?? devices[0];
  return { devices, active, current, listed };
}
