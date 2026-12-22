import type { Page } from "@playwright/test";
import {
  addCustomEmoji,
  removeCustomEmoji,
  sendMessage,
} from "../e2e/seed.mjs";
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
  await addCustomEmoji(tokens.ada, cat, still());
  const partyEmoji = await addCustomEmoji(tokens.ada, party, moving());
  expect(partyEmoji.fileId, "the GIF is animated").not.toBe(
    partyEmoji.stillFileId,
  );

  const A = await (await browser.newContext()).newPage();
  const B = await (
    await browser.newContext({
      permissions: ["clipboard-read", "clipboard-write"],
    })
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
  // Hovered, it shows large over its name.
  await image(B, first, cat).hover();
  await expect(B.getByRole("tooltip")).toHaveText(`:${cat}:`);
  await expect(
    B.getByRole("tooltip").locator(".emoji-tip-figure img.custom-emoji"),
  ).toBeVisible();
  await B.mouse.move(0, 0);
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

  // Copying the message gives the names. A mouse selection takes the
  // caret out of the composer, which has it since the channel opened;
  // selectText does not, so it is let go first.
  await B.locator(COMPOSER).blur();
  await rowByText(B, first).locator(".md-lines").selectText();
  await B.keyboard.press("ControlOrMeta+c");
  expect(await B.evaluate(() => navigator.clipboard.readText())).toBe(
    `the resident :${cat}: runs the place :${party}:`,
  );

  // Pasting it gives the emoji back, as images in the composer; so does
  // a copy running across two messages.
  const bComposer = B.locator(COMPOSER);
  await bComposer.click();
  await B.keyboard.press("ControlOrMeta+v");
  await expect(bComposer.locator("img.custom-emoji")).toHaveCount(2);
  await expect(
    bComposer.locator(`img.custom-emoji[data-mention-handle="${party}"]`),
  ).toHaveCount(1);
  await bComposer.press("ControlOrMeta+a");
  await bComposer.press("Backspace");
  await B.evaluate(
    ([from, to]) => {
      const lines = [...document.querySelectorAll(".message-content")];
      const start = lines.find((line) => line.textContent?.includes(from));
      const end = lines.find((line) => line.textContent?.includes(to));
      if (!start || !end) throw new Error("rows not found");
      const range = document.createRange();
      range.setStartBefore(start);
      range.setEndAfter(end);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
    },
    [first, "plain words for height"],
  );
  await B.keyboard.press("ControlOrMeta+c");
  await B.evaluate(() => getSelection()?.removeAllRanges());
  await bComposer.click();
  await B.keyboard.press("ControlOrMeta+v");
  await expect(bComposer.locator("img.custom-emoji")).toHaveCount(2);
  await expect(bComposer).toContainText("plain words for height");
  await bComposer.press("ControlOrMeta+a");
  await bComposer.press("Backspace");

  // A message of only emoji draws them large.
  await composer.pressSequentially(`:${cat}: :${cat}:`);
  await A.keyboard.press("Enter");
  const large = B.locator(".message-content.emoji-only img.custom-emoji");
  await expect(large).toHaveCount(2);
  const inline = await image(B, first, cat).boundingBox();
  const big = await large.first().boundingBox();
  expect(big && inline && big.height > inline.height * 1.3).toBe(true);

  // The picker: This server between Recent and Common, searchable.
  await openPicker(B, first);
  const sections = picker(B).locator(".emoji-section");
  await expect(sections.nth(0)).toHaveText("This server");
  await expect(sections.nth(1)).toHaveText("Common");
  const partyOption = picker(B).locator(
    `.emoji-custom .emoji-option[title=":${party}:"]`,
  );
  // It plays once the stills have loaded (custom-emoji-picker.spec.ts).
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
  await chip(A).hover();
  await expect(A.getByRole("tooltip")).toHaveText(
    `:${party}:bea${suffix} reacted`,
  );
  // Below the chip, off the message, unless that would run past the
  // bottom of the message list: then above.
  const tipBox = await A.getByRole("tooltip").boundingBox();
  const chipBox = await chip(A).boundingBox();
  const listBox = await A.locator(".message-list").boundingBox();
  if (!tipBox || !chipBox || !listBox) throw new Error("no boxes");
  const chipBottom = chipBox.y + chipBox.height;
  if (chipBottom + 8 + tipBox.height <= listBox.y + listBox.height) {
    expect(tipBox.y).toBeGreaterThanOrEqual(chipBottom);
  } else {
    expect(tipBox.y + tipBox.height).toBeLessThanOrEqual(chipBox.y);
  }
  await A.mouse.move(0, 0);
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
  // The message is copied first, to paste after.
  await rowByText(B, first).locator(".md-lines").selectText();
  await B.keyboard.press("ControlOrMeta+c");
  await removeCustomEmoji(tokens.ada, partyEmoji.id);
  const added = `new_${suffix}`;
  await addCustomEmoji(tokens.ada, added, still());
  await expect(chip(B)).toHaveCount(0);
  await expect(image(B, first, party)).toHaveCount(0);
  await expect(rowByText(B, first).locator(".message-content")).toContainText(
    `:${party}:`,
  );
  await expect(image(B, first, cat)).toBeVisible();
  // Pasted, the removed one reads as its name.
  await bComposer.click();
  await B.keyboard.press("ControlOrMeta+v");
  await expect(bComposer.locator("img.custom-emoji")).toHaveCount(1);
  await expect(bComposer).toContainText(`:${party}:`);
  await openPicker(B, first);
  await expect(
    picker(B).locator(`.emoji-option[title=":${party}:"]`),
  ).toHaveCount(0);
  await expect(
    picker(B).locator(`.emoji-custom .emoji-option[title=":${added}:"]`),
  ).toHaveCount(1);
  await B.keyboard.press("Escape");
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
  // One picked from the editor's own :name: list goes in as its image.
  await editor.pressSequentially(` :cat_${suffix.slice(0, 2)}`);
  await A.locator(".emoji-suggest .mention-option", { hasText: `:${cat}:` })
    .first()
    .click();
  await expect(editor.locator("img.custom-emoji")).toHaveCount(2);
  await editor.press("Enter");
  const edited = rowByText(A, "here again");
  await expect(edited.locator(".edited-marker")).toBeVisible();
  const images = edited.locator(".message-content img.custom-emoji");
  await expect(images).toHaveCount(2);
  for (const shown of await images.all()) {
    await expect(shown).toHaveAttribute("alt", `:${cat}:`);
  }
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

test("the list is fetched once, not per row", async ({ browser }) => {
  const { suffix, tokens, channels } = await seed({ channels: ["general"] });
  const cat = `cat_${suffix}`;
  await addCustomEmoji(tokens.ada, cat, still());
  for (let row = 0; row < 80; row++) {
    await sendMessage(tokens.ada, channels.general, `row ${row} :${cat}:`);
  }
  const A = await (await browser.newContext()).newPage();
  let asked = 0;
  A.on("request", (request) => {
    if (request.url().endsWith("/ListCustomEmoji")) asked++;
  });
  await signIn(A, tokens.ada);
  await expect(rowByText(A, "row 79")).toBeVisible();
  // Up to the top and back, drawing new rows each way.
  const list = A.locator(".message-list");
  for (let trip = 0; trip < 6; trip++) {
    await list.evaluate((element) => {
      element.scrollTop = 0;
    });
    await A.waitForTimeout(300);
  }
  await list.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  const settled = asked;
  expect(settled, "the first load, and Ready's").toBeLessThanOrEqual(2);
  await A.waitForTimeout(1500);
  // A not-happened check: it keeps its sleep.
  expect(asked, "scrolling asks for nothing").toBe(settled);

  // Opening the picker asks once, as nothing says may_add changed.
  await rowByText(A, "row 79").hover();
  await rowByText(A, "row 79")
    .locator('.message-action[aria-label="Add reaction"]')
    .click();
  await expect(picker(A)).toBeVisible();
  await expect.poll(() => asked).toBe(settled + 1);
});

test("a name with paired underscores, and copying from the editor", async ({
  browser,
}) => {
  const { tokens } = await seed({ channels: ["general"] });
  const tight = "party__time";
  await addCustomEmoji(tokens.ada, tight, still());
  const A = await (
    await browser.newContext({
      permissions: ["clipboard-read", "clipboard-write"],
    })
  ).newPage();
  await signIn(A, tokens.ada);
  const drawn = (text: string) =>
    rowByText(A, text).locator(`img.custom-emoji[alt=":${tight}:"]`);

  // Typed in full in the composer, beside underscores that would pair
  // with its own as underline.
  const composer = A.locator(COMPOSER);
  await composer.click();
  await composer.pressSequentially(`__so__ :${tight}: and __on`);
  await A.keyboard.press("Enter");
  await expect(drawn("and __on")).toBeVisible();

  // In the message editor.
  await say(A, "edit me");
  const row = rowByText(A, "edit me");
  await row.hover();
  await row.locator('.message-action[aria-label="Edit"]').click();
  const editor = row.locator(".message-editor .rich-editor-content");
  await editor.press("End");
  await editor.pressSequentially(` :${tight}:`);
  await editor.press("Enter");
  await expect(drawn("edit me")).toBeVisible();

  // Copied out of the editor, an emoji reads as its name, and pastes back
  // as itself.
  await composer.click();
  await composer.pressSequentially(`hi :${tight.slice(0, 7)}`);
  await A.keyboard.press("Enter");
  await expect(composer.locator("img.custom-emoji")).toHaveCount(1);
  await composer.press("ControlOrMeta+a");
  await composer.press("ControlOrMeta+c");
  const copied = await A.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    return {
      text: await (await item.getType("text/plain")).text(),
      html: await (await item.getType("text/html")).text(),
    };
  });
  expect(copied.text.trim()).toBe(`hi :${tight}:`);
  expect(copied.html).toContain(`alt=":${tight}:"`);
  await composer.press("Backspace");
  await expect(composer.locator("img.custom-emoji")).toHaveCount(0);
  await A.keyboard.press("ControlOrMeta+v");
  await expect(composer.locator("img.custom-emoji")).toHaveAttribute(
    "alt",
    `:${tight}:`,
  );

  // In a thread's composer.
  const root = rowByText(A, "and __on");
  await root.hover();
  await root.locator('.message-action[aria-label="Reply in thread"]').click();
  const threadComposer = A.locator(
    ".side-panel .composer .rich-editor-content",
  );
  await threadComposer.click();
  await threadComposer.pressSequentially(`in the thread :${tight}:`);
  await A.keyboard.press("Enter");
  await expect(
    A.locator(".side-panel")
      .locator(".message", { hasText: "in the thread" })
      .locator(`img.custom-emoji[alt=":${tight}:"]`),
  ).toBeVisible();
});
