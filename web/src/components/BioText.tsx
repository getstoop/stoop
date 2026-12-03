import { bioParts } from "../core/bioLinks";

// A bio's text, with each web address a link that opens in a new tab,
// as links in messages do. Everything else is plain text.
export function BioText({ bio }: { bio: string }) {
  let at = 0;
  return bioParts(bio).map((part) => {
    const key = at;
    at += part.text.length;
    return part.href ? (
      <a key={key} href={part.href} target="_blank" rel="noopener noreferrer">
        {part.text}
      </a>
    ) : (
      part.text
    );
  });
}
