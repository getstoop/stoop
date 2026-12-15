import type { Page } from "@playwright/test";
import { setSpaceRole } from "../e2e/seed.mjs";
import { acceptDialog, expect, seed, signIn, test } from "./lib";

// The Access form's "Who can create spaces", saved with its own Save.
const setSpaceCreation = async (page: Page, value: string) => {
  const select = page.locator('select[name="space-creation"]');
  await select.selectOption(value);
  const form = page.locator("form", { has: select });
  await form.locator(".setting-actions button.primary").click();
  await expect(form.locator(".setting-actions .hint")).toHaveText("Saved.");
};

// Server and space admins: a plain member is still only offered joining;
// made an admin of their space, they are offered creating one, and do.
test("space admins create spaces when the server lets them", async ({
  browser,
}) => {
  const { tokens, ids, space } = await seed({
    users: ["ada", "bea"],
    channels: ["general"],
  });
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, "/admin");
  await A.locator('.settings-tab[data-tab="server"]').click();
  await setSpaceCreation(A, "Server and space admins");
  await expect(
    A.getByText("Admins of any space can create new ones."),
    "the choice says what it means",
  ).toBeVisible();

  try {
    const B = await (await browser.newContext()).newPage();
    await signIn(B, tokens.bea);
    await expect(B.locator(".sidebar-header .space-name")).toHaveText(
      "Stoop HQ",
    );
    const addSpace = B.locator('button[aria-label="Add a space"]');
    await expect(
      addSpace,
      "a plain member is only offered joining",
    ).toHaveAttribute("aria-haspopup", "dialog");

    await setSpaceRole(tokens.ada, space.id, ids.bea, "SPACE_ROLE_ADMIN");
    await expect(
      addSpace,
      "made an admin of the space, she is offered creating one",
    ).toHaveAttribute("aria-haspopup", "menu");
    await addSpace.click();
    await B.getByRole("menuitem", { name: "Create a space" }).click();
    await acceptDialog(B, "Porch");
    await expect(B.locator(".sidebar-header .space-name")).toHaveText("Porch");
  } finally {
    await setSpaceCreation(A, "Server admins only");
  }
});
