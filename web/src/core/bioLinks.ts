import { trimUrl, URL_ANYWHERE } from "./markdown";

export type BioPart = { text: string; href?: string };

// A bio is plain text; the only thing made of it is a web address. This
// finds addresses the way messages do (http or https, trailing
// punctuation left out) and splits the text around them. A part with an
// href is a link whose text is the address as typed.
export function bioParts(bio: string): BioPart[] {
  const parts: BioPart[] = [];
  let at = 0;
  for (const m of bio.matchAll(URL_ANYWHERE)) {
    const href = trimUrl(m[0]);
    // Nothing after the scheme is no address: it stays text.
    if (/^https?:\/\/$/i.test(href)) continue;
    if (m.index > at) parts.push({ text: bio.slice(at, m.index) });
    parts.push({ text: href, href });
    at = m.index + href.length;
  }
  if (at < bio.length) parts.push({ text: bio.slice(at) });
  return parts;
}
