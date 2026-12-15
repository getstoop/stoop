import type { EditorLine } from "@stoop/core/editor/lines";

// The custom emoji the field's lines hold, by ID, each once, as one
// string (the same while they are), for useFieldEmoji.
export function emojiInLines(lines: EditorLine[]): string {
  const found = new Set<string>();
  for (const line of lines) {
    for (const run of line.runs) if ("mention" in run && run.mention.kind === "emoji") found.add(run.mention.id);
  }
  return [...found].join(" ");
}
