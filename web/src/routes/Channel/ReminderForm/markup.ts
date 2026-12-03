// The server reads a reminder's tokens through a message's Markdown, so
// one in `code` or a ||spoiler|| is saved as text and names nobody
// (docs/architecture/messaging.md → Mentions). Whether the caret, at the
// end of before, is in code or a spoiler that is still open: a "\"
// escapes the next character, nothing in code is a marker, and "||"
// opens nothing with whitespace after it and closes nothing with
// whitespace before it.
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
      // An opener needs something other than whitespace after it, and a
      // closer something other than whitespace before it, as the
      // server's parser has them (matchDelimited, findCloser).
      const next = spoiler ? before[i - 1] : before[i + 2];
      if (next !== undefined && !/\s/.test(next)) spoiler = !spoiler;
      i++;
    }
  }
  return code || spoiler;
}
