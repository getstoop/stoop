import { previewText } from "@stoop/core/markdown/text";
import { useMemo } from "react";
import { parse } from "./blocks";
import { useMessageLinks } from "./useMessageLinks";

// A message's words on one line for the label of a row that is read as
// one (a search result, a pin), as the body draws them: a spoiler
// covered, and a bare link to a message here as who said it and where.
export function useSpokenPreview(content: string): string {
  const lines = useMemo(
    () =>
      parse(content).blocks.flatMap((block) => {
        if (block.type === "code") return [];
        return block.type === "list" ? block.rows.flatMap((row) => row.lines) : block.lines;
      }),
    [content],
  );
  const links = useMessageLinks(lines);
  return previewText(content, (href) => links.get(href)?.words ?? href);
}
