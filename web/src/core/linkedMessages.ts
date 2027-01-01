// Which links in a message get a card showing the message they lead to:
// LinkedMessages, on web and the phone. docs/architecture/messaging.md → Links to messages.
import { linksIn } from "./markdown";
import { type LinkedMessage, linkedMessage } from "./shareLinks";

// As many cards as a message gets link previews.
const MAX_CARDS = 3;

export type LinkedMessageCard = {
  target: LinkedMessage;
  // Every link in the message to that message: removing the card
  // dismisses them all.
  hrefs: string[];
};

// A card for each of the first three messages linked, in the order first
// linked, less any whose links someone dismissed
// (Message.dismissed_link_urls): one dismissed link takes the card away,
// and no fourth takes its place, as with link previews.
export function linkedMessageCards(
  content: string,
  origins: string[],
  dismissed: string[],
): LinkedMessageCard[] {
  // No link, no parse: most messages stop here.
  if (!content.includes("://")) return [];
  const cards: LinkedMessageCard[] = [];
  for (const href of linksIn(content)) {
    const target = linkedMessage(href, origins);
    if (!target) continue;
    const card = cards.find(
      (other) => other.target.messageId === target.messageId,
    );
    if (card) card.hrefs.push(href);
    else cards.push({ target, hrefs: [href] });
  }
  return cards
    .slice(0, MAX_CARDS)
    .filter((card) => !card.hrefs.some((href) => dismissed.includes(href)));
}
