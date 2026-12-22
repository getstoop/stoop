import { expect, seed, signIn, test } from "./lib";

// Emoji shortcodes: the :query autocomplete over the composer (arrows,
// Enter, Tab, Esc), conversion on send, and the same conversion from the
// inline editor.
// Ported from web/e2e/shortcodes.mjs (STOOP-238). The composer is typed
// into a key at a time throughout — the list opens and filters per
// keystroke, which one fill() would skip.
test("emoji shortcodes and the suggestion list", async ({ browser }) => {
  const { tokens } = await seed({ users: ["ada"], channels: ["general"] });
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);

  const composer = A.locator(".composer .rich-editor-content");
  const options = A.locator(".emoji-suggest .mention-option");
  // The body only (attachments, cards and the edited marker also live in
  // .message-content).
  const lastMessage = A.locator(".message-content .md-lines").last();
  await expect(composer).toBeVisible();

  // Typing :so opens suggestions; the alias comes first; Enter inserts
  // the emoji.
  await composer.pressSequentially("oh no :so");
  await expect(
    options.first().locator(".emoji-suggest-emoji"),
    '":so" suggests 😭 first',
  ).toHaveText("😭");
  await expect(
    options.first().locator(".muted"),
    "and names it :sob:",
  ).toHaveText(":sob:");
  await expect(options.first(), "first suggestion is selected").toHaveClass(
    /selected/,
  );

  await A.keyboard.press("ArrowDown");
  await expect(options.nth(1), "ArrowDown moves the selection").toHaveClass(
    /selected/,
  );
  await A.keyboard.press("ArrowUp");
  await expect(options.first(), "ArrowUp moves it back").toHaveClass(
    /selected/,
  );
  await A.keyboard.press("Enter");
  await expect(composer, "Enter inserts the emoji and a space").toHaveText(
    "oh no 😭 ",
  );
  await expect(options, "list closes after picking").toHaveCount(0);

  // Enter now sends, and the message carries the real emoji.
  await A.keyboard.press("Enter");
  await expect(lastMessage, "message sent with the emoji").toHaveText(
    "oh no 😭",
  );

  // An unpicked shortcode converts on send. What does and does not
  // convert is api/shortcodes.test.ts.
  await composer.pressSequentially("ship it :rocket: ");
  await A.keyboard.press("Escape");
  await A.keyboard.press("Enter");
  await expect(lastMessage, "send converts the shortcode").toHaveText(
    "ship it 🚀",
  );

  // Tab picks too; Esc closes without inserting; a Unicode-derived name
  // works.
  await composer.pressSequentially(":loudly_cry");
  await expect(
    options.first().locator(".emoji-suggest-emoji"),
    "Unicode-derived names are suggested",
  ).toHaveText("😭");
  await A.keyboard.press("Escape");
  await expect(options, "Esc closes the list").toHaveCount(0);
  await expect(composer, "and keeps the text").toHaveText(":loudly_cry");
  await composer.pressSequentially("i");
  await expect(options.first(), "typing on reopens the list").toHaveClass(
    /selected/,
  );
  await A.keyboard.press("Tab");
  await expect(composer, "Tab picks the highlighted suggestion").toHaveText(
    "😭 ",
  );
  await A.keyboard.press("Enter");
  await expect(composer, "the draft clears on send").toHaveText("");

  // Colons in ordinary text don't open the list.
  // Straight after a send the composer re-renders; typing into it with no
  // delay interleaves the keystrokes ("nothise: t").
  await composer.pressSequentially("note: this", { delay: 20 });
  await expect(composer, "the draft is what was typed").toHaveText(
    "note: this",
  );
  await expect(
    options,
    "a colon followed by a space is not a query",
  ).toHaveCount(0);
  await A.keyboard.press("Enter");
  await expect(lastMessage).toHaveText("note: this");

  // Editing converts as well.
  const last = A.locator(".message").last();
  await last.hover();
  await last.locator('.message-action[aria-label="Edit"]').click();
  await A.locator(".message-editor .rich-editor-content").pressSequentially(
    " :+1:",
  );
  await A.keyboard.press("Enter");
  await expect(lastMessage, "the inline editor converts on save").toHaveText(
    /^note: this 👍/,
  );

  // The inline editor opens the same list. Esc shuts it and keeps the
  // edit open, Enter picks from it without saving, and a click picks too.
  const editor = A.locator(".message-editor .rich-editor-content");
  await last.hover();
  await last.locator('.message-action[aria-label="Edit"]').click();
  await editor.pressSequentially(" :so");
  await expect(
    options.first().locator(".emoji-suggest-emoji"),
    "the inline editor suggests emoji",
  ).toHaveText("😭");
  await expect(
    options.last(),
    "the whole list is in the window",
  ).toBeInViewport({ ratio: 1 });
  await A.keyboard.press("Escape");
  await expect(options, "Esc closes the list").toHaveCount(0);
  await expect(editor, "and leaves the edit open").toHaveText(/ :so$/);
  await editor.pressSequentially("b");
  await expect(options.first()).toHaveClass(/selected/);
  await A.keyboard.press("Enter");
  await expect(editor, "Enter picks and does not save").toHaveText(/ 😭 $/);
  await expect(options).toHaveCount(0);
  await editor.pressSequentially(":rocket");
  await options.first().click();
  await expect(editor, "a click picks").toHaveText(/ 😭 🚀 $/);
  await A.keyboard.press("Enter");
  await expect(editor, "Enter then saves").toHaveCount(0);
  await expect(lastMessage).toHaveText(/ 😭 🚀/);

  // Code keeps a :name: as typed, so no list opens in it; out of it, one
  // does again.
  await composer.press("ControlOrMeta+e");
  await composer.pressSequentially("a :smile");
  await expect(composer.locator("code")).toHaveText("a :smile");
  await expect(options, "no list in the composer's code").toHaveCount(0);
  await composer.press("ControlOrMeta+e");
  await composer.pressSequentially(" :smile");
  await expect(options.first(), "a list after the code").toBeVisible();
  await A.keyboard.press("Escape");

  await last.hover();
  await last.locator('.message-action[aria-label="Edit"]').click();
  const format = (name: string) =>
    A.locator(".message-editor").getByRole("button", { name, exact: true });
  await editor.pressSequentially(" ");
  await format("Inline code").click();
  await editor.pressSequentially("a :smile");
  await expect(editor.locator("code")).toHaveText("a :smile");
  await expect(options, "no list in the editor's code").toHaveCount(0);
  await format("Inline code").click();
  await editor.pressSequentially(" :smile");
  await expect(options.first(), "a list after the code").toBeVisible();
  await A.keyboard.press("Escape");
  await format("Code block").click();
  await editor.pressSequentially(" :smirk");
  await expect(editor.locator("pre")).toHaveText(/ :smirk$/);
  await expect(options, "no list in a code block").toHaveCount(0);
});
