import { acceptDialog, ageSessions, expect, seed, signIn, test } from "./lib";

// Server admin actions that hand out lasting access need a recent sign-in
// (STOOP-512). The server refuses an old session before the handler runs
// (internal/app/e2e_admin_confirm_test.go has the list). The tabs ask up
// front (reauth.spec.ts); this is the fallback, for a window that closes
// while a dialog is already open: the dialog keeps working, its Save is
// refused and offers "Confirm it's you", and that brings them back.
test("a dialog open when the window closes still offers to confirm", async ({
  browser,
}) => {
  const { tokens } = await seed();
  const admin = await (await browser.newContext()).newPage();
  await signIn(admin, tokens.ada, "/admin?tab=login");

  await admin.locator("button[data-add-provider]").click();
  await admin.locator('button[data-preset="Google"]').click();
  // The sign-in grows old with the dialog open.
  await ageSessions();
  await admin.locator('input[name="provider-client-id"]').fill("client-123");
  await admin
    .locator('input[name="provider-client-secret"]')
    .fill("hunter2hunter2");
  await admin.locator('button[form="provider-form"]').click();

  await expect(
    admin.locator(".modal[data-dialog]"),
    "the refusal offers to confirm",
  ).toContainText("Confirm it's you");
  await acceptDialog(admin);
  await expect(admin, "on the confirm page, with the way back").toHaveURL(
    /\/confirm\?next=.*admin.*login/,
  );
  await expect(
    admin.locator('[data-provider-row="google"]'),
    "nothing was saved",
  ).toHaveCount(0);
});
