import type { Page } from "@playwright/test";
import { addCustomEmoji, removeCustomEmoji } from "../e2e/seed.mjs";
import { animatedGif } from "./gif";
import { COMPOSER, expect, rowByText, say, seed, signIn, test } from "./lib";
import { png } from "./png";

// Using custom emoji on the web (STOOP-700): in messages, the composer's
// :name: list, the editor, reaction chips and the picker, and a change to
// the list reaching an open page without a reload.

const still = () => png(16, 16, () => [240, 140, 60]);
const moving = () =>
  animatedGif(16, [
    [200, 40, 40],
    [40, 40, 200],
  ]);

const picker = (page: Page) => page.locator(".emoji-picker");
const openPicker = async (page: Page, text: string) => {
  const row = rowByText(page, text);
  await row.hover();
  await row.locator('.message-action[aria-label="Add reaction"]').click();
  await expect(picker(page)).toBeVisible();
};
const image = (page: Page, text: string, name: string) =>
  rowByText(page, text).locator(
    `.message-content img.custom-emoji[alt=":${name}:"]`,
  );

test("custom emoji in messages, reactions and the picker", async ({
  browser,
}) => {
  const { suffix, tokens } = await seed({ channels: ["general"] });
  // Names unique to this run: the list is the whole server's.
  const cat = `cat_${suffix}`;
  const party = `party_${suffix}`;
  const catEmoji = await addCustomEmoji(tokens.ada, cat, still());
  const partyEmoji = await addCustomEmoji(tokens.ada, party, moving());
  expect(partyEmoji.fileId, "the GIF is animated").not.toBe(
    partyEmoji.stillFileId,
  );

  const A = await (await browser.newContext()).newPage();
  const B = await (
    await browser.newContext({ permissions: ["clipboard-read"] })
  ).newPage();
  await signIn(A, tokens.ada);
  await signIn(B, tokens.bea);

  // Picking from the :name: list puts the image in the composer; the
  // server's own come first.
  const composer = A.locator(COMPOSER);
  await composer.click();
  await composer.pressSequentially(`the resident :${cat.slice(0, 6)}`);
  const suggest = A.locator(".emoji-suggest");
  await expect(suggest.locator(".mention-option").first()).toContainText(
    `:${cat}:`,
  );
  await expect(
    suggest.locator(".mention-option").first().locator("img.custom-emoji"),
  ).toBeVisible();
  await A.keyboard.press("Enter");
  await expect(composer.locator("img.custom-emoji")).toHaveAttribute(
    "alt",
    `:${cat}:`,
  );
  // A :name: typed in full is sent as the emoji too.
  await composer.pressSequentially(`runs the place :${party}:`);
  await A.keyboard.press("Enter");

  const first = "the resident";
  await expect(image(B, first, cat)).toBeVisible();
  await expect(image(B, first, cat)).toHaveAttribute("title", `:${cat}:`);
  await expect(image(B, first, party)).toHaveAttribute(
    "src",
    `/files/${partyEmoji.fileId}`,
  );

  // The image sits in the line without raising it.
  await say(A, "plain words for height");
  const lineHeight = async (text: string) =>
    (await rowByText(B, text).locator(".md-lines").boundingBox())?.height;
  expect(await lineHeight(first)).toBe(
    await lineHeight("plain words for height"),
  );

  // Copying the message gives the names.
  await rowByText(B, first).locator(".md-lines").selectText();
  await B.keyboard.press("ControlOrMeta+c");
  expect(await B.evaluate(() => navigator.clipboard.readText())).toBe(
    `the resident :${cat}: runs the place :${party}:`,
  );

  // A message of only emoji draws them large.
  await composer.pressSequentially(`:${cat}: :${cat}:`);
  await A.keyboard.press("Enter");
  const large = B.locator(".message-content.emoji-only img.custom-emoji");
  await expect(large).toHaveCount(2);
  const inline = await image(B, first, cat).boundingBox();
  const big = await large.first().boundingBox();
  expect(big && inline && big.height > inline.height * 1.3).toBe(true);

  // The picker: This server between Recent and Common, stills, searchable.
  await openPicker(B, first);
  const sections = picker(B).locator(".emoji-section");
  await expect(sections.nth(0)).toHaveText("This server");
  await expect(sections.nth(1)).toHaveText("Common");
  const partyOption = picker(B).locator(
    `.emoji-custom .emoji-option[title=":${party}:"]`,
  );
  await expect(partyOption.locator("img")).toHaveAttribute(
    "src",
    `/files/${partyEmoji.stillFileId}`,
  );
  // It plays while pointed at.
  await partyOption.hover();
  await expect(partyOption.locator("img")).toHaveAttribute(
    "src",
    `/files/${partyEmoji.fileId}`,
  );
  await picker(B).getByLabel("Search emoji").fill(party);
  await expect(
    picker(B).locator(".emoji-results .emoji-option").first(),
  ).toHaveAttribute("title", `:${party}:`);
  await picker(B).getByLabel("Search emoji").press("Enter");

  // The chip shows the image and reads as the name.
  const chip = (page: Page) => rowByText(page, first).locator(".reaction-chip");
  await expect(chip(A).locator("img.custom-emoji")).toHaveAttribute(
    "src",
    `/files/${partyEmoji.fileId}`,
  );
  await expect(chip(A)).toHaveAttribute(
    "title",
    `bea${suffix} reacted with :${party}:`,
  );
  await expect(chip(A)).toHaveAttribute(
    "aria-label",
    new RegExp(`^:${party}: 1, bea${suffix}$`),
  );
  // Clicking the chip adds the same reaction.
  await chip(A).click();
  await expect(chip(B).locator(".reaction-count")).toHaveText("2");

  // Recent holds it.
  await openPicker(B, first);
  await expect(picker(B).locator(".emoji-section").first()).toHaveText(
    "Recent",
  );
  await expect(
    picker(B).locator(`.emoji-recent .emoji-option[title=":${party}:"]`),
  ).toHaveCount(1);
  await B.keyboard.press("Escape");

  // Removed: the open page drops the reaction, the image becomes its
  // name, and Recent forgets it, without a reload. A new one appears.
  await removeCustomEmoji(tokens.ada, partyEmoji.id);
  const added = `new_${suffix}`;
  await addCustomEmoji(tokens.ada, added, still());
  await expect(chip(B)).toHaveCount(0);
  await expect(image(B, first, party)).toHaveCount(0);
  await expect(rowByText(B, first).locator(".message-content")).toContainText(
    `:${party}:`,
  );
  await expect(image(B, first, cat)).toBeVisible();
  await openPicker(B, first);
  await expect(
    picker(B).locator(`.emoji-option[title=":${party}:"]`),
  ).toHaveCount(0);
  await expect(
    picker(B).locator(`.emoji-custom .emoji-option[title=":${added}:"]`),
  ).toHaveCount(1);
  await B.keyboard.press("Escape");
  expect(catEmoji.name).toBe(cat);
});

test("editing keeps a custom emoji", async ({ browser }) => {
  const { suffix, tokens } = await seed({ channels: ["general"] });
  const cat = `cat_${suffix}`;
  const emoji = await addCustomEmoji(tokens.ada, cat, still());
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await say(A, `look :${cat}: here`);
  const row = rowByText(A, "look");
  await expect(row.locator("img.custom-emoji")).toBeVisible();

  await row.hover();
  await row.locator('.message-action[aria-label="Edit"]').click();
  const editor = row.locator(".message-editor .rich-editor-content");
  await expect(editor.locator("img.custom-emoji")).toHaveAttribute(
    "src",
    `/files/${emoji.fileId}`,
  );
  await editor.press("End");
  await editor.pressSequentially(" again");
  await editor.press("Enter");
  const edited = rowByText(A, "here again");
  await expect(edited.locator(".edited-marker")).toBeVisible();
  await expect(edited.locator("img.custom-emoji")).toHaveAttribute(
    "alt",
    `:${cat}:`,
  );
});

test("reduced motion shows the still", async ({ browser }) => {
  const { suffix, tokens } = await seed({ channels: ["general"] });
  const party = `party_${suffix}`;
  const emoji = await addCustomEmoji(tokens.ada, party, moving());
  const A = await (
    await browser.newContext({ reducedMotion: "reduce" })
  ).newPage();
  await signIn(A, tokens.ada);
  await say(A, `still :${party}:`);
  await expect(image(A, "still", party)).toHaveAttribute(
    "src",
    `/files/${emoji.stillFileId}`,
  );
});
