import { REPORT_NOTE_MAX } from "@stoop/core/reports";

// A report's note, counted as the server counts it: in characters (code
// points), not the UTF-16 units a text field's maxLength counts, so an
// emoji is one.

export function noteLength(note: string): number {
  return Array.from(note).length;
}

// The note cut to the limit, whole characters kept.
export function clampNote(note: string): string {
  const chars = Array.from(note);
  return chars.length > REPORT_NOTE_MAX ? chars.slice(0, REPORT_NOTE_MAX).join("") : note;
}
