import type { Locator, Page } from "@playwright/test";
import { COMPOSER, expect, seed, signIn, test } from "./lib";

// A dialog opened from the keyboard gives the focus back to the button
// that opened it when it closes, whatever inside it took the focus on
// open: a prompt's field, a form's autofocused field, a confirm's
// autofocused button; and a dialog that took another's place gives it
// to that one's opener (STOOP-496).
test("a dialog returns focus to its opener", async ({ browser }) => {
  const { tokens } = await seed({ channels: ["general"] });
  const A: Page = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await A.locator(COMPOSER).waitFor();

  const dialog = A.locator(".modal");
  const openFrom = async (opener: Locator) => {
    await opener.focus();
    await A.keyboard.press("Enter");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.locator(":focus"),
      "the focus moved into the dialog",
    ).toHaveCount(1);
  };

  // ---- A prompt, which leaves the first focus to the modal
  const topic = A.locator(".channel-topic.empty");
  await openFrom(topic);
  await expect(dialog).toHaveAttribute("data-dialog", "prompt");
  await A.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(topic, "Escape on a prompt returns to its button").toBeFocused();

  // ---- A form whose first field is marked autoFocus
  const spaceId = new URL(A.url()).pathname.split("/")[2];
  await A.goto(`/s/${spaceId}/settings?tab=groups`);
  const newGroup = A.getByRole("button", { name: "New group" });
  await openFrom(newGroup);
  await expect(
    dialog.getByLabel("Name", { exact: true }),
    "the form's own choice of field has the focus",
  ).toBeFocused();
  await A.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(
    newGroup,
    "Escape on a form returns to its button",
  ).toBeFocused();

  await openFrom(newGroup);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    newGroup,
    "Cancel on a form returns to its button",
  ).toBeFocused();

  // ---- A confirm, which autofocuses one of its buttons
  await A.locator(".space-pill.avatar").click();
  await expect(A).toHaveURL(/\/profile$/);

  // ---- A dialog that another replaces: the opener the second one saw
  // was inside the first, so it goes back to the first one's opener
  await A.locator('.settings-tab[data-tab="security"]').click();
  const newToken = A.getByRole("button", { name: "New token" });
  await openFrom(newToken);
  await dialog.getByLabel("Name", { exact: true }).fill("backup script");
  await dialog.getByRole("checkbox").first().check();
  await dialog.getByRole("button", { name: "Create token" }).click();
  await expect(dialog.locator("h2")).toContainText("is ready");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    newToken,
    "the dialog that replaced the form returns to the form's button",
  ).toBeFocused();

  const logout = A.locator(".logout-link");
  await openFrom(logout);
  await expect(dialog).toHaveAttribute("data-dialog", "confirm");
  await expect(
    dialog.getByRole("button", { name: "Cancel" }),
    "a destructive confirm starts on Cancel",
  ).toBeFocused();
  await A.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(
    logout,
    "Cancel on a confirm returns to its button",
  ).toBeFocused();
  await expect(A, "and nothing was confirmed").toHaveURL(/\/profile\?/);
});
