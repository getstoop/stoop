// The composer card and its keyboard on Android, where the keyboard
// going (the back gesture) closes the card: which goings are the
// member's. The system says a keyboard has gone as it starts to go,
// says the next has come as soon as it is asked for, and may then say
// "gone" once more as the first finishes, the second never having
// shown. A card reopened while the last keyboard is still going (a
// quick Stop after a recording began) meets exactly that, and must not
// close on it.

// How long a keyboard has to have been up for the card before its going
// is taken for the member putting it away. Nobody dismisses a keyboard
// sooner after it appears, and the stale "gone" of the keyboard before
// arrives well inside it.
export const KEYBOARD_SETTLE_MS = 400;

// When a card whose keyboard has not shown asks for it again, in
// milliseconds after it opened. Past the last, a card with no keyboard
// (a hardware one) closes on a keyboard's going as it always did.
export const KEYBOARD_ASKS: readonly number[] = [300, 700, 1500];

// Whether a keyboard's going closes the card: `sinceOpened` is how long
// the card has been open, `sinceShown` how long since the keyboard last
// came up for it (null when it has not). Otherwise the going is not
// this card's, and the field asks for its keyboard again.
export function keyboardWasPutAway(sinceOpened: number, sinceShown: number | null): boolean {
  if (sinceShown === null) return sinceOpened > KEYBOARD_ASKS[KEYBOARD_ASKS.length - 1];
  return sinceShown >= KEYBOARD_SETTLE_MS;
}
