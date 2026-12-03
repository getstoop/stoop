import { expect, say, seed, signIn, test } from "./lib";

// A message grouped under the one before has no author line: hovering it
// shows its time in the avatar column.
test("a grouped message shows its time on hover", async ({ page }) => {
  const { tokens } = await seed({ channels: ["general"] });
  await signIn(page, tokens.ada);
  for (const text of ["first of the group", "second of the group"]) {
    await say(page, text);
    await page.locator(".message-content", { hasText: text }).waitFor();
  }

  const rows = page.locator(".message");
  const time = rows.nth(1).locator(".message-gutter-time");
  await expect(rows.nth(0).locator(".message-gutter-time")).toHaveCount(0);
  await rows.nth(0).hover();
  await expect(time).toBeHidden();
  await rows.nth(1).hover();
  await expect(time).toBeVisible();
  await expect(time).toHaveText(/\d:\d\d/);
});
