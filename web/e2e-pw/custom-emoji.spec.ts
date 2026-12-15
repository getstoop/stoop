import type { Page } from "@playwright/test";
import { setSpaceRole } from "../e2e/seed.mjs";
import { acceptDialog, expect, say, seed, signIn, test } from "./lib";
import { png } from "./png";

// The Emoji window (STOOP-699): opened from the emoji picker and from
// server settings, adding with the name typed as a name, the server's
// refusals beside the form, removing after a question, and a space admin
// adding once the server lets them.

const WINDOW = '.modal[aria-labelledby]:has(h2:text-is("Emoji"))';
const image = (name: string, size = 8) => ({
  name,
  mimeType: "image/png",
  buffer: png(size, size, () => [240, 140, 60]),
});

const openPicker = async (page: Page) => {
  const message = page.locator(".message").first();
  await message.hover();
  await message.locator('.message-action[aria-label="Add reaction"]').click();
  await expect(page.locator(".emoji-picker")).toBeVisible();
};

const LIST = "**/stoop.chat.v1.ChatService/ListCustomEmoji";
const ADD = "**/stoop.chat.v1.ChatService/AddCustomEmoji";

// Holds the page's calls to a procedure until release() is called.
const hold = async (page: Page, url: string) => {
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  await page.route(url, async (route) => {
    await held;
    await route.continue();
  });
  return () => release();
};

const pickImage = (page: Page, file: ReturnType<typeof image>) =>
  page.locator(`${WINDOW} .emoji-add input[type="file"]`).setInputFiles(file);

test("adding and removing custom emoji", async ({ browser }) => {
  const { tokens } = await seed({ channels: ["general"] });
  const A = await (await browser.newContext()).newPage();
  const B = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await signIn(B, tokens.bea);
  await say(A, "fresh emoji soon");

  // Only someone who may add is offered it in the picker, once the list
  // has said so.
  const listed = B.waitForResponse((r) => r.url().includes("ListCustomEmoji"));
  await openPicker(B);
  expect(
    (await (await listed).json()).mayAdd,
    "the server says she may not",
  ).toBeFalsy();
  await expect(
    B.getByRole("button", { name: "Add emoji" }),
    "a member may not add",
  ).toHaveCount(0);

  await openPicker(A);
  await A.locator(".emoji-picker")
    .getByRole("button", { name: "Add emoji" })
    .click();
  await expect(A.locator(".emoji-picker")).toHaveCount(0);
  const win = A.locator(WINDOW);
  await expect(win.getByText("No custom emoji yet.")).toBeVisible();
  const imageButton = win.getByRole("button", {
    name: /^(Choose|Change) image$/,
  });
  await expect(imageButton, "the first step has the focus").toBeFocused();

  // An empty name is filled from the file's. While the add is out,
  // neither the name nor the image can change.
  const name = win.getByLabel("Name");
  await pickImage(A, image("Bodega Cat.png"));
  await expect(name).toHaveValue("bodega_cat");
  const releaseAdd = await hold(A, ADD);
  await win.getByRole("button", { name: "Add emoji" }).click();
  await expect(name).toHaveAttribute("readonly", "");
  await expect(imageButton).toHaveAttribute("aria-disabled", "true");
  await name.press("x");
  await expect(name, "typing changes nothing").toHaveValue("bodega_cat");
  releaseAdd();
  const row = win.locator(".emoji-row", { hasText: ":bodega_cat:" });
  await expect(row).toContainText("Added by you");
  await expect(name, "the form clears for the next").toHaveValue("");
  await expect(name).not.toHaveAttribute("readonly");
  await expect(win.locator(".emoji-search .muted")).toHaveText("1 of 500");
  await A.unroute(ADD);

  // Escape empties the search before it closes anything.
  const search = win.getByLabel("Search emoji");
  await search.fill("zz");
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(win).toBeVisible();

  // A rewrite mid-name keeps the caret where it was.
  await name.fill("bodegacat");
  await name.evaluate((input: HTMLInputElement) =>
    input.setSelectionRange(6, 6),
  );
  await name.pressSequentially("-X");
  await expect(name).toHaveValue("bodega_xcat");
  expect(
    await name.evaluate((input: HTMLInputElement) => input.selectionStart),
  ).toBe(8);

  // Typed as a name; a taken one and a standard one are refused alike.
  await pickImage(A, image("x.png"));
  await name.fill("Bodega-Cat");
  await expect(name).toHaveValue("bodega_cat");
  await win.getByRole("button", { name: "Add emoji" }).click();
  await expect(win.locator('.emoji-add [role="alert"]')).toHaveText(
    "There’s already an emoji called :bodega_cat:.",
  );
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await name.fill("taco");
  await win.getByRole("button", { name: "Add emoji" }).click();
  await expect(win.locator('.emoji-add [role="alert"]')).toHaveText(
    "There’s already an emoji called :taco:.",
  );

  // Too big is refused before it is sent.
  await pickImage(A, {
    name: "huge.png",
    mimeType: "image/png",
    buffer: Buffer.alloc((1 << 20) + 1),
  });
  await expect(win.locator('.emoji-add [role="alert"]')).toHaveText(
    "That image is over 1 MB.",
  );

  // Removing asks first.
  await row.getByRole("button", { name: "Remove :bodega_cat:" }).click();
  await expect(A.locator(".modal[data-dialog] h2")).toHaveText(
    "Remove :bodega_cat:?",
  );
  await acceptDialog(A);
  await expect(win.getByText("No custom emoji yet.")).toBeVisible();
  await expect(imageButton, "the last one gone, adding is next").toBeFocused();
  await A.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
});

test("space admins add emoji when the server lets them", async ({
  browser,
}) => {
  const { tokens, ids, space } = await seed({ channels: ["general"] });
  const A = await (await browser.newContext()).newPage();
  const B = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, "/admin");
  await A.locator('.settings-tab[data-tab="server"]').click();
  const select = A.locator('select[name="emoji-creation"]');
  await select.selectOption("Server and space admins");
  const form = A.locator("form", { has: select });
  await form.locator(".setting-actions button.primary").click();
  await expect(form.locator(".setting-actions .hint")).toHaveText("Saved.");

  try {
    // Ada adds one from settings. The list answers after the window
    // opened, and the focus goes to the image button then.
    const releaseList = await hold(A, LIST);
    await form.getByRole("button", { name: "Manage emoji" }).click();
    const winA = A.locator(WINDOW);
    await expect(winA.getByText("Loading…")).toBeVisible();
    releaseList();
    await expect(
      winA.getByRole("button", { name: "Choose image" }),
      "focus waits for the form",
    ).toBeFocused();
    await A.unroute(LIST);
    await pickImage(A, image("lgtm.png"));
    // A request lost on the way can be sent again as it is.
    await A.route(ADD, (route) => route.abort(), { times: 1 });
    const add = winA.getByRole("button", { name: "Add emoji" });
    await add.click();
    await expect(winA.locator('.emoji-add [role="alert"]')).toBeVisible();
    await expect(add).toBeEnabled();
    await add.click();
    await expect(winA.locator(".emoji-row")).toHaveCount(1);

    // Bea, made an admin of the space, is offered it, adds one, and may
    // remove only her own.
    await signIn(B, tokens.bea);
    await say(B, "porch party");
    await setSpaceRole(tokens.ada, space.id, ids.bea, "SPACE_ROLE_ADMIN");
    await openPicker(B);
    await B.locator(".emoji-picker")
      .getByRole("button", { name: "Add emoji" })
      .click();
    const winB = B.locator(WINDOW);
    await pickImage(B, image("porch.png"));
    await winB.getByRole("button", { name: "Add emoji" }).click();
    await expect(winB.locator(".emoji-row")).toHaveCount(2);
    await expect(
      winB.locator(".emoji-row", { hasText: ":porch:" }).getByRole("button"),
    ).toHaveText("Remove");
    await expect(
      winB.locator(".emoji-row", { hasText: ":lgtm:" }).getByRole("button"),
      "not someone else's",
    ).toHaveCount(0);

    // Ada's open window hears of it.
    await expect(
      winA.locator(".emoji-row", { hasText: ":porch:" }),
    ).toBeVisible();
  } finally {
    await A.keyboard.press("Escape");
    await select.selectOption("Server admins only");
    await form.locator(".setting-actions button.primary").click();
    await expect(form.locator(".setting-actions .hint")).toHaveText("Saved.");
  }
});
