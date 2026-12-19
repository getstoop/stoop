import { createPersonalToken } from "../e2e/seed.mjs";
import { expect, seed, signIn, test } from "./lib";

// The app fills the window and only its panes scroll; the document itself
// never does. A box absolutely positioned inside a pane with no positioned
// ancestor used to be placed against the window instead, outside the
// shell's clip: the personal tokens table's hidden "Actions" header, low
// on Security in a short window, let the whole app scroll up past it.
test("the document never scrolls under the app", async ({ browser }) => {
  const { tokens } = await seed();
  await createPersonalToken(tokens.ada, ["PERMISSION_MESSAGES_READ"]);
  const page = await (
    await browser.newContext({ viewport: { width: 1280, height: 600 } })
  ).newPage();
  await signIn(page, tokens.ada, "/profile?tab=security");
  await expect(page.locator(".personal-tokens .dt-sr")).toHaveCount(1);
  // The hidden header sits below the window's bottom edge here.
  const below = await page
    .locator(".personal-tokens .dt-sr")
    .evaluate((el) => el.getBoundingClientRect().top > window.innerHeight);
  expect(below, "the hidden header is below the window").toBe(true);

  const overflow = await page.evaluate(() => {
    const root = document.scrollingElement as HTMLElement;
    return root.scrollHeight - root.clientHeight;
  });
  expect(overflow, "nothing makes the document scrollable").toBe(0);
});
