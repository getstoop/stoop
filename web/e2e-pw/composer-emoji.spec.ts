import type { Locator, Page } from "@playwright/test";
import { addCustomEmoji } from "../e2e/seed.mjs";
import { COMPOSER, expect, rowByText, say, seed, signIn, test } from "./lib";
import { png } from "./png";

// The composer's emoji button (STOOP-706): it opens the reactions'
// picker above the box, a pick goes in at the caret or over the
// selection, and the picker closes back to the words.

const WINDOW = '.modal[aria-labelledby]:has(h2:text-is("Emoji"))';
const still = () => png(16, 16, () => [240, 140, 60]);

const picker = (page: Page) =>
  page.getByRole("dialog", { name: "Insert emoji" });
const emojiButton = (scope: Page | Locator) =>
  scope.locator(".composer").getByRole("button", { name: "Emoji" });

// Opens the picker from a composer's button and picks what a search for
// the query finds first.
const pickFrom = async (scope: Page | Locator, page: Page, query: string) => {
  await emojiButton(scope).click();
  await expect(picker(page)).toBeVisible();
  await picker(page).getByLabel("Search emoji").fill(query);
  await picker(page).locator(".emoji-results .emoji-option").first().click();
  await expect(picker(page)).toHaveCount(0);
};

test("a pick goes in at the caret or over the selection, and is sent", async ({
  browser,
}) => {
  const { suffix, tokens } = await seed({ channels: ["general"] });
  const cat = `cat_${suffix}`;
  await addCustomEmoji(tokens.ada, cat, still());
  const A = await (await browser.newContext()).newPage();
  const B = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await signIn(B, tokens.bea);

  const composer = A.locator(COMPOSER);
  await composer.click();
  await composer.pressSequentially("hello world");
  for (let step = 0; step < 6; step++) await A.keyboard.press("ArrowLeft");

  // Above the box, clear of the words, and named for what a pick does.
  await emojiButton(A).click();
  await expect(picker(A)).toBeVisible();
  const box = await A.locator(".composer-input").boundingBox();
  const shown = await picker(A).boundingBox();
  expect(shown && box && shown.y + shown.height).toBeLessThanOrEqual(
    box?.y ?? 0,
  );
  await picker(A).locator(".emoji-common .emoji-option").first().click();
  await expect(picker(A)).toHaveCount(0);
  await expect(composer, "the caret is back in the words").toBeFocused();
  // Mid-sentence, no space is added, and typing carries on after it.
  await A.keyboard.type("!");
  await expect(composer).toHaveText("hello👍! world");

  // Over a selection, a custom one goes in as its image, with a space
  // after it at the end of the line.
  await A.keyboard.press("End");
  for (let step = 0; step < 5; step++) {
    await A.keyboard.press("Shift+ArrowLeft");
  }
  await pickFrom(A, A, cat);
  await expect(composer.locator("img.custom-emoji")).toHaveAttribute(
    "alt",
    `:${cat}:`,
  );
  await A.keyboard.type("ok");
  await expect(composer).toHaveText("hello👍!  ok");
  await A.keyboard.press("Enter");

  const sent = rowByText(B, "hello👍!");
  await expect(sent.locator(".message-content")).toHaveText("hello👍! ok");
  await expect(
    sent.locator(`.message-content img.custom-emoji[alt=":${cat}:"]`),
  ).toBeVisible();

  // In code a custom one is its name, as the editor has it.
  await composer.pressSequentially("see ");
  await A.keyboard.press("ControlOrMeta+e");
  await pickFrom(A, A, cat);
  await expect(composer.locator("img.custom-emoji")).toHaveCount(0);
  await expect(composer.locator("code")).toHaveText(`:${cat}: `);
  await A.keyboard.press("Enter");
  await expect(rowByText(B, "see").locator(".message-content code")).toHaveText(
    `:${cat}:`,
  );
});

test("a thread's composer, closing, and Add emoji for who may add", async ({
  browser,
}) => {
  const { suffix, tokens } = await seed({ channels: ["general"] });
  const A = await (await browser.newContext()).newPage();
  const B = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await signIn(B, tokens.bea);
  await say(A, `stoop talk ${suffix}`);

  // From a thread.
  const root = rowByText(A, `stoop talk ${suffix}`);
  await root.hover();
  await root.locator('.message-action[aria-label="Reply in thread"]').click();
  const panel = A.locator(".side-panel");
  const threadComposer = panel.locator(COMPOSER);
  await threadComposer.click();
  await threadComposer.pressSequentially("on the stoop ");
  await pickFrom(panel, A, "sunflower");
  await expect(threadComposer).toBeFocused();
  await A.keyboard.press("Enter");
  await expect(
    panel.locator(".message-content", { hasText: "on the stoop 🌻" }),
  ).toHaveCount(1);

  // Escape, a second press and a press outside close it, the caret
  // where it was.
  const composer = A.locator(".channel-view").locator(COMPOSER);
  await composer.click();
  await composer.pressSequentially("ab");
  await A.keyboard.press("ArrowLeft");
  const main = A.locator(".channel-view");
  await emojiButton(main).click();
  await expect(picker(A)).toBeVisible();
  await A.keyboard.press("Escape");
  await expect(picker(A)).toHaveCount(0);
  await expect(composer).toBeFocused();

  await emojiButton(main).click();
  await expect(picker(A)).toBeVisible();
  await emojiButton(main).click();
  // Not reopened by the click after the press that closed it.
  await A.waitForTimeout(300);
  await expect(picker(A)).toHaveCount(0);
  await expect(composer).toBeFocused();

  await emojiButton(main).click();
  await expect(picker(A)).toBeVisible();
  await A.locator(".channel-view .message-list").click({
    position: { x: 20, y: 20 },
  });
  await expect(picker(A)).toHaveCount(0);
  // The press decides where the focus goes; back in the words, the caret
  // is where it was.
  await composer.focus();
  await A.keyboard.type("-");
  await expect(composer, "the caret did not move").toHaveText("a-b");

  // Add emoji: only for who may add; it opens the Emoji window, and
  // closing that gives the words the focus back.
  await emojiButton(B).click();
  await expect(picker(B)).toBeVisible();
  await expect(
    picker(B).getByRole("button", { name: "Add emoji" }),
  ).toHaveCount(0);
  await emojiButton(main).click();
  await picker(A).getByRole("button", { name: "Add emoji" }).click();
  await expect(picker(A)).toHaveCount(0);
  const win = A.locator(WINDOW);
  await expect(win).toBeVisible();
  await A.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  await expect(composer).toBeFocused();
});
