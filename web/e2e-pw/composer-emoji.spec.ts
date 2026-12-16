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
  const ada = await (await browser.newContext()).newPage();
  const bea = await (await browser.newContext()).newPage();
  await signIn(ada, tokens.ada);
  await signIn(bea, tokens.bea);

  const composer = ada.locator(COMPOSER);
  await composer.click();
  await composer.pressSequentially("hello world");
  for (let step = 0; step < 6; step++) await ada.keyboard.press("ArrowLeft");

  // Above the box, clear of the words, and named for what a pick does.
  await emojiButton(ada).click();
  await expect(picker(ada)).toBeVisible();
  const box = await ada.locator(".composer-input").boundingBox();
  const shown = await picker(ada).boundingBox();
  expect(shown && box && shown.y + shown.height).toBeLessThanOrEqual(
    box?.y ?? 0,
  );
  await picker(ada).locator(".emoji-common .emoji-option").first().click();
  await expect(picker(ada)).toHaveCount(0);
  await expect(composer, "the caret is back in the words").toBeFocused();
  // Mid-sentence, no space is added, and typing carries on after it.
  await ada.keyboard.type("!");
  await expect(composer).toHaveText("hello👍! world");

  // Over a selection, a custom one goes in as its image, with a space
  // after it at the end of the line.
  await ada.keyboard.press("End");
  for (let step = 0; step < 5; step++) {
    await ada.keyboard.press("Shift+ArrowLeft");
  }
  await pickFrom(ada, ada, cat);
  await expect(composer.locator("img.custom-emoji")).toHaveAttribute(
    "alt",
    `:${cat}:`,
  );
  await ada.keyboard.type("ok");
  await expect(composer).toHaveText("hello👍!  ok");
  await ada.keyboard.press("Enter");

  const sent = rowByText(bea, "hello👍!");
  await expect(sent.locator(".message-content")).toHaveText("hello👍! ok");
  await expect(
    sent.locator(`.message-content img.custom-emoji[alt=":${cat}:"]`),
  ).toBeVisible();

  // In code a custom one is its name, as the editor has it.
  await composer.pressSequentially("see ");
  await ada.keyboard.press("ControlOrMeta+e");
  await pickFrom(ada, ada, cat);
  await expect(composer.locator("img.custom-emoji")).toHaveCount(0);
  await expect(composer.locator("code")).toHaveText(`:${cat}: `);
  await ada.keyboard.press("Enter");
  await expect(
    rowByText(bea, "see").locator(".message-content code"),
  ).toHaveText(`:${cat}:`);
});

test("a thread's composer, closing, and Add emoji for who may add", async ({
  browser,
}) => {
  const { suffix, tokens } = await seed({ channels: ["general"] });
  const ada = await (await browser.newContext()).newPage();
  const bea = await (await browser.newContext()).newPage();
  await signIn(ada, tokens.ada);
  await signIn(bea, tokens.bea);
  await say(ada, `stoop talk ${suffix}`);

  // From a thread.
  const root = rowByText(ada, `stoop talk ${suffix}`);
  await root.hover();
  await root.locator('.message-action[aria-label="Reply in thread"]').click();
  const panel = ada.locator(".side-panel");
  const threadComposer = panel.locator(COMPOSER);
  await threadComposer.click();
  await threadComposer.pressSequentially("on the stoop ");
  await pickFrom(panel, ada, "sunflower");
  await expect(threadComposer).toBeFocused();
  await ada.keyboard.press("Enter");
  await expect(
    panel.locator(".message-content", { hasText: "on the stoop 🌻" }),
  ).toHaveCount(1);

  // Escape, a second press and a press outside close it, the caret
  // where it was.
  const composer = ada.locator(".channel-view").locator(COMPOSER);
  await composer.click();
  await composer.pressSequentially("ab");
  await ada.keyboard.press("ArrowLeft");
  const main = ada.locator(".channel-view");
  await emojiButton(main).click();
  await expect(picker(ada)).toBeVisible();
  await ada.keyboard.press("Escape");
  await expect(picker(ada)).toHaveCount(0);
  await expect(composer).toBeFocused();

  await emojiButton(main).click();
  await expect(picker(ada)).toBeVisible();
  await emojiButton(main).click();
  // Not reopened by the click after the press that closed it.
  await ada.waitForTimeout(300);
  await expect(picker(ada)).toHaveCount(0);
  await expect(composer).toBeFocused();

  await emojiButton(main).click();
  await expect(picker(ada)).toBeVisible();
  // A press elsewhere leaves the focus to what was pressed, even a
  // button that keeps its own composer's focus by cancelling mousedown.
  await panel.getByRole("button", { name: "Formatting" }).click();
  await expect(picker(ada)).toHaveCount(0);
  await ada.waitForTimeout(300);
  await expect(composer, "the focus is not taken back").not.toBeFocused();
  // Back in the words, the caret is where it was.
  await composer.focus();
  await ada.keyboard.type("-");
  await expect(composer, "the caret did not move").toHaveText("a-b");

  // Add emoji: only for who may add; it opens the Emoji window, and
  // closing that gives the words the focus back.
  await emojiButton(bea).click();
  await expect(picker(bea)).toBeVisible();
  await expect(
    picker(bea).getByRole("button", { name: "Add emoji" }),
  ).toHaveCount(0);
  await emojiButton(main).click();
  await picker(ada).getByRole("button", { name: "Add emoji" }).click();
  await expect(picker(ada)).toHaveCount(0);
  const win = ada.locator(WINDOW);
  await expect(win).toBeVisible();
  await ada.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  await expect(composer).toBeFocused();
});

// Opens a thread on a fresh message, its composer focused.
const openThread = async (page: Page, text: string) => {
  await say(page, text);
  const root = rowByText(page, text);
  await root.hover();
  await root.locator('.message-action[aria-label="Reply in thread"]').click();
  const panel = page.locator(".side-panel");
  await panel.locator(COMPOSER).click();
  return panel;
};

// Escape closed the picker, and only the picker: the panel would be on
// its way out by now.
const panelStays = async (page: Page, panel: Locator, shown: Locator) => {
  await page.keyboard.press("Escape");
  await expect(shown).toHaveCount(0);
  await page.waitForTimeout(400);
  await expect(panel, "the thread stays open").toBeVisible();
  await expect(panel).not.toHaveClass(/leaving/);
};

test("Escape in a thread closes only the composer's picker", async ({
  browser,
}) => {
  const { suffix, tokens } = await seed({ channels: ["general"] });
  const ada = await (await browser.newContext()).newPage();
  await signIn(ada, tokens.ada);
  const panel = await openThread(ada, `stoop talk ${suffix}`);
  await emojiButton(panel).click();
  await expect(picker(ada)).toBeVisible();
  await panelStays(ada, panel, picker(ada));
  await expect(panel.locator(COMPOSER)).toBeFocused();
});

test("Escape in a thread closes only a reaction's picker", async ({
  browser,
}) => {
  const { suffix, tokens } = await seed({ channels: ["general"] });
  const ada = await (await browser.newContext()).newPage();
  await signIn(ada, tokens.ada);
  const panel = await openThread(ada, `stoop talk ${suffix}`);
  const message = panel.locator(".message").first();
  await message.hover();
  await message.locator('.message-action[aria-label="Add reaction"]').click();
  const reaction = ada.getByRole("dialog", { name: "Add reaction" });
  await expect(reaction).toBeVisible();
  await panelStays(ada, panel, reaction);
});

test("the picker follows the box as the window gets shorter", async ({
  browser,
}) => {
  const { tokens } = await seed({ channels: ["general"] });
  const ada = await (
    await browser.newContext({ viewport: { width: 1280, height: 720 } })
  ).newPage();
  await signIn(ada, tokens.ada);
  await ada.locator(COMPOSER).click();
  await emojiButton(ada).click();
  await expect(picker(ada)).toBeVisible();

  // As an on-screen keyboard does when the search takes the focus.
  for (const height of [360, 240]) {
    await ada.setViewportSize({ width: 1280, height });
    await expect(async () => {
      const shown = await picker(ada).boundingBox();
      expect(shown?.y).toBeGreaterThanOrEqual(0);
      expect((shown?.y ?? 0) + (shown?.height ?? 0)).toBeLessThanOrEqual(
        height,
      );
    }).toPass();
    await expect(picker(ada).getByLabel("Search emoji")).toBeInViewport();
    await expect(
      picker(ada).locator(".emoji-common .emoji-option").first(),
    ).toBeInViewport();
  }
  // With room above the box, it sits clear of it.
  await ada.setViewportSize({ width: 1280, height: 720 });
  await expect(async () => {
    const shown = await picker(ada).boundingBox();
    const now = await ada.locator(".composer-input").boundingBox();
    expect((shown?.y ?? 0) + (shown?.height ?? 0)).toBeLessThanOrEqual(
      now?.y ?? 0,
    );
  }).toPass();
});
