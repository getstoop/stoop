import type { DeviceKind } from "./voice";

// What a device row says about a device, from the browser's label alone:
// a name without the hardware id some browsers append, and a short note
// where the label says plainly what the device is. Browsers report no
// connection type, so a label that says nothing gets no note rather than
// a guess.

// "Logitech Webcam C920 (046d:082d)": a USB vendor and product id.
const HARDWARE_ID = /\s*\([0-9a-f]{4}:[0-9a-f]{4}\)$/i;
// Chromium on a Mac: "MacBook Pro Microphone (Built-in)". The note says it.
const BUILT_IN = /\s*\(built-in\)$/i;
// Chromium's entry for whatever the system's default is: "Default - …".
const SYSTEM_DEFAULT = /^default\s+-\s+/i;

export function deviceName(label: string): string {
  let name = label.trim().replace(SYSTEM_DEFAULT, "");
  for (;;) {
    const next = name.replace(HARDWARE_ID, "").replace(BUILT_IN, "");
    if (next === name) break;
    name = next;
  }
  return name || label.trim();
}

// The first rule that matches wins, most specific first: an iPhone's
// microphone reached over Bluetooth is still Continuity.
const NOTES: [RegExp, string][] = [
  [/\b(iphone|ipad)\b/i, "Continuity"],
  [/\b(airpods|bluetooth)\b/i, "Bluetooth"],
  [/\busb\b/i, "USB"],
  [/\b(built-in|macbook)\b/i, "Built in"],
];

export function deviceNote(label: string, kind: DeviceKind): string | null {
  if (SYSTEM_DEFAULT.test(label.trim())) return "System default";
  if (/\bvirtual\b/i.test(label))
    return kind === "videoinput" ? "Virtual camera" : "Virtual device";
  for (const [pattern, note] of NOTES) if (pattern.test(label)) return note;
  return null;
}
