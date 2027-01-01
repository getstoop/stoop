import { type Inline, parseTokens } from "@stoop/core/markdown";
import { type MentionChannels, type MentionRef, mentionText } from "@stoop/core/mentions";

// One line of a paragraph: its inlines and its place in the message (the
// block's index, then the line's), from which every node's path follows.
export type Line = { path: string; nodes: Inline[] };

// A spoiler's place in the message, the same for every drawing of the
// same content: the block's index, the line's, then each node's down to
// it. Spoilers are revealed by it and links keyed by it (native.ts).
export const nodePath = (parent: string, index: number) => `${parent}.${index}`;

// Text that is not Markdown (a delivered reminder's) as one line of a
// paragraph: each mention token a mention, drawn as a message's are, and
// every other character as typed (core/markdown parseTokens).
export const tokenLine = (content: string): Line => ({ path: nodePath("0", 0), nodes: parseTokens(content) });

// A mention's words as the message draws them: a channel the screen
// lists by its current name, anything else as its token's handle.
export function mentionWords(ref: MentionRef, channels: MentionChannels | undefined): string {
  const channel = ref.kind === "channel" ? channels?.get(ref.id) : undefined;
  return channel ? `#${channel.name}` : mentionText(ref);
}

// A paragraph as a screen reader says it while a spoiler in it is
// covered: the spoiler's words are not said, `cover` is. Mentions read
// as `words` gives them and bare links as `bareLink` does, the words
// drawn.
export function spoken(
  lines: Line[],
  isCovered: (path: string) => boolean,
  cover: string,
  words: (ref: MentionRef) => string = mentionText,
  bareLink: (href: string) => string = (href) => href,
): string {
  const walk = (nodes: Inline[], parent: string): string =>
    nodes
      .map((node, index) => {
        const path = nodePath(parent, index);
        switch (node.type) {
          case "text":
          case "code":
            return node.text;
          case "mention":
            return words(node.mention);
          case "link":
            return node.label ? walk(node.label, path) : bareLink(node.href);
          case "spoiler":
            return isCovered(path) ? cover : walk(node.children, path);
          default:
            return walk(node.children, path);
        }
      })
      .join("");
  return lines.map((line) => walk(line.nodes, line.path)).join("\n");
}

// The IDs of the custom emoji in a paragraph, each once: those under a
// cover too, unless told what is covered.
export function emojiIn(lines: Line[], isCovered: (path: string) => boolean = () => false): string[] {
  const found = new Set<string>();
  const walk = (nodes: Inline[], parent: string) => {
    for (const [index, node] of nodes.entries()) {
      const path = nodePath(parent, index);
      if (node.type === "mention") {
        if (node.mention.kind === "emoji") found.add(node.mention.id);
      } else if (node.type === "spoiler" && isCovered(path)) continue;
      else if (node.type === "link") walk(node.label ?? [], path);
      else if ("children" in node) walk(node.children, path);
    }
  };
  for (const line of lines) walk(line.nodes, line.path);
  return [...found];
}

// The addresses of the links in a paragraph with no words of their own,
// each once, those under a cover too.
export function bareLinksIn(lines: Line[]): string[] {
  const found = new Set<string>();
  const walk = (nodes: Inline[]) => {
    for (const node of nodes) {
      if (node.type === "link") {
        if (!node.label) found.add(node.href);
      } else if ("children" in node) walk(node.children);
    }
  };
  for (const line of lines) walk(line.nodes);
  return [...found];
}

// Whether any spoiler among these nodes, at parent, is still covered.
export function coveredIn(nodes: Inline[], parent: string, isCovered: (path: string) => boolean): boolean {
  return nodes.some((node, index) => {
    const path = nodePath(parent, index);
    if (node.type === "spoiler") return isCovered(path) || coveredIn(node.children, path, isCovered);
    if (node.type === "link") return !!node.label && coveredIn(node.label, path, isCovered);
    return "children" in node && coveredIn(node.children, path, isCovered);
  });
}

// Whether any spoiler in a paragraph is still covered.
export function anyCovered(lines: Line[], isCovered: (path: string) => boolean): boolean {
  return lines.some((line) => coveredIn(line.nodes, line.path, isCovered));
}

// The path of a paragraph's first covered spoiler in reading order, the
// outermost where one covers another: what activating it reveals.
export function firstCovered(lines: Line[], isCovered: (path: string) => boolean): string | undefined {
  const find = (nodes: Inline[], parent: string): string | undefined => {
    for (const [index, node] of nodes.entries()) {
      const path = nodePath(parent, index);
      if (node.type === "spoiler" && isCovered(path)) return path;
      const inner = node.type === "link" ? node.label : "children" in node ? node.children : undefined;
      const found = inner && find(inner, path);
      if (found) return found;
    }
    return undefined;
  };
  for (const line of lines) {
    const found = find(line.nodes, line.path);
    if (found) return found;
  }
  return undefined;
}
