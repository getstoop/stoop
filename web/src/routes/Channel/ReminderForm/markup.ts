// The server reads a reminder's tokens through a message's Markdown, so
// one in `code` or a ||spoiler|| is saved as text and names nobody
// (docs/architecture/messaging.md → Mentions). Whether the caret, at the
// end of before, is in code or a spoiler that is still open: a "\"
// escapes the next character, and nothing in code is a marker.
export function insideCodeOrSpoiler(before: string): boolean {
  let code = false;
  let spoiler = false;
  for (let i = 0; i < before.length; i++) {
    const char = before[i];
    if (!code && char === "\\") {
      i++;
    } else if (char === "`") {
      code = !code;
    } else if (!code && char === "|" && before[i + 1] === "|") {
      spoiler = !spoiler;
      i++;
    }
  }
  return code || spoiler;
}
