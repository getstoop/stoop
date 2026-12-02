// The server reads a reminder's tokens through a message's Markdown, so
// one in `code` or a ||spoiler|| is saved as text and names nobody
// (docs/architecture/messaging.md → Mentions). Whether the caret, at the
// end of before, is in code or a spoiler that is still open: a "\"
// escapes the next character, nothing in code is a marker, and "||"
// with whitespace after it opens nothing.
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
      // An opener needs something other than whitespace after it, as
      // the server's parser has it (matchDelimited).
      const after = before[i + 2];
      if (spoiler || (after !== undefined && !/\s/.test(after))) {
        spoiler = !spoiler;
      }
      i++;
    }
  }
  return code || spoiler;
}
