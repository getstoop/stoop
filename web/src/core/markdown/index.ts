// The message format: a small chat-style Markdown subset, parsed into a
// tree that the renderer turns into React nodes (never HTML strings).
// The server's port is internal/chat/markdown.go; the two share test cases.

export { parseMarkdown } from "./blocks";
export { parseInline, parseTokens, trimUrl, URL_ANYWHERE } from "./inline";
export {
  isBlankMessage,
  linksIn,
  plainLines,
  plainText,
  previewText,
} from "./text";
export type { Block, Inline, ListItem } from "./types";
