// A server's contact as something to open: the https link it is, or the
// email address behind a mailto. The server keeps one or the other
// (internal/instance/instance_contact.go) and tells them apart the same
// way, by the lowercase "https://" a link starts with.

export type ServerContact = {
  kind: "link" | "email";
  // What opening the contact opens.
  href: string;
  // What to show for it: the address, or the link without its scheme.
  text: string;
};

const LINK_PREFIX = "https://";

// Null when the server has no contact.
export function serverContact(contact: string): ServerContact | null {
  const value = contact.trim();
  if (value === "") return null;
  if (value.startsWith(LINK_PREFIX)) {
    const text = value.slice(LINK_PREFIX.length).replace(/\/$/, "");
    return { kind: "link", href: value, text: text || value };
  }
  return { kind: "email", href: mailtoHref(value), text: value };
}

// The address escaped so nothing in it can start a query (a subject, a
// second recipient) or end the address early; the "@" stays readable.
// Half of a surrogate pair, which cannot be escaped, becomes U+FFFD.
function mailtoHref(address: string): string {
  const whole = address.replace(/[\uD800-\uDFFF]/gu, "�");
  return `mailto:${encodeURIComponent(whole).replace(/%40/g, "@")}`;
}
