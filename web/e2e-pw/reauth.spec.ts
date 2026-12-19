import { createOutgoing } from "../e2e/seed.mjs";
import { ageSessions, expect, say, seed, signIn, test } from "./lib";

// Confirm it's you (STOOP-511): a session too old for account changes
// confirms on /confirm and comes back with a new one. The rules are
// covered over HTTP in internal/auth/recent_sign_in_test.go; this is the
// person's side of it, and the other tab that must carry on.
test("confirming it's you before account changes", async ({ browser }) => {
  const { tokens, password } = await seed();
  await ageSessions();
  const context = await browser.newContext();
  const P = await context.newPage();
  const other = await context.newPage(); // another tab, same browser
  await signIn(P, tokens.ada, "/profile?tab=security");
  await signIn(other, tokens.ada);

  const banner = P.locator(".confirm-banner");
  const save = P.locator(
    '.card:has(input[autocomplete="new-password"]) button[type="submit"]',
  );
  const waiting = P.locator(".needs-confirm").first();
  await expect(banner, "an old sign-in is asked to confirm").toBeVisible();
  await expect(save, "and the forms wait for it").toBeDisabled();
  await expect(waiting, "dimmed while they wait").toHaveCSS("opacity", "0.5");
  await expect(
    P.locator(".sessions-section"),
    "signing out needs no confirming, so it comes first, undimmed",
  ).toHaveCSS("opacity", "1");

  await banner.getByRole("button", { name: "Confirm it's you" }).click();
  await expect(P).toHaveURL(/\/confirm\?next=/);
  const field = P.locator('input[autocomplete="current-password"]');
  await field.fill("not the password");
  await P.getByRole("button", { name: "Confirm" }).click();
  await expect(
    P.locator(".front-door-form .error, .front-door-form .field-error").first(),
    "a wrong password says only that it didn't work",
  ).toHaveText("Couldn't confirm it's you. Try again.");

  await field.fill(password);
  await P.getByRole("button", { name: "Confirm" }).click();
  await expect(P, "back where they were").toHaveURL(/\/profile\?tab=security$/);
  await expect(banner, "with a recent sign-in").toHaveCount(0);
  await expect(save).toBeEnabled();
  await expect(waiting).toHaveCSS("opacity", "1");

  // The other tab's socket was opened with the replaced session; it picks
  // up the new one and keeps hearing the room rather than signing out.
  const bea = await (await browser.newContext()).newPage();
  await signIn(bea, tokens.bea);
  await say(bea, "still there?");
  await expect(
    other.locator(".message-content", { hasText: "still there?" }),
    "the other tab is still live",
  ).toBeVisible();
  await expect(other).not.toHaveURL(/\/login/);
});

// Server admin's tabs say so before anything is started, rather than
// refusing a form once it's filled in: what needs a recent sign-in is
// greyed under the banner, the rest of the tab carries on, and confirming
// comes back to the same tab.
test("server admin asks to confirm it's you up front", async ({ browser }) => {
  const { suffix, tokens, password } = await seed();
  await ageSessions();
  const admin = await (await browser.newContext()).newPage();
  await signIn(admin, tokens.ada, "/admin?tab=integrations");

  const banner = admin.locator(".confirm-banner");
  await expect(banner, "an old sign-in is asked to confirm").toContainText(
    "Confirm it's you to add bots, tokens or webhooks.",
  );
  await expect(
    admin.getByRole("button", { name: "New bot" }),
    "a new bot waits for it",
  ).toBeDisabled();
  await expect(
    admin.locator("#webhooks-outgoing"),
    "the switches don't",
  ).toBeEnabled();

  await admin.locator('.settings-tab[data-tab="login"]').click();
  await expect(banner).toContainText(
    "Confirm it's you to change login settings.",
  );
  await expect(
    admin.locator(".providers-form"),
    "login providers wait, dimmed",
  ).toHaveCSS("opacity", "0.5");
  await expect(
    admin.locator("[data-add-provider]"),
    "and adding one waits for it",
  ).toBeDisabled();
  await expect(
    admin.locator("select#password-sign-in"),
    "password sign-in doesn't wait",
  ).toBeEnabled();

  await admin.locator('.settings-tab[data-tab="email"]').click();
  await expect(banner).toContainText(
    "Confirm it's you to change email settings.",
  );
  const mail = admin.locator(".email-settings");
  await expect(mail, "the mail settings wait, dimmed").toHaveCSS(
    "opacity",
    "0.5",
  );
  await expect(
    mail.getByRole("button", { name: "Save" }),
    "Save with them",
  ).toBeDisabled();

  await admin.locator('.settings-tab[data-tab="accounts"]').click();
  await expect(banner).toContainText(
    "Confirm it's you to change roles or reset passwords.",
  );
  const bea = `bea${suffix}`;
  await admin
    .locator(".dt-row", { hasText: `@${bea}` })
    .locator(`button[aria-label="Actions for @${bea}"]`)
    .click();
  const menu = admin.locator(".dots-menu");
  const makeAdmin = menu.getByRole("menuitem", { name: /Make admin/ });
  await expect(makeAdmin, "a role change waits for it").toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(makeAdmin, "and says so").toContainText("Confirm first");
  await expect(
    menu.getByRole("menuitem", { name: /Reset password/ }),
  ).toHaveAttribute("aria-disabled", "true");
  await expect(
    menu.getByRole("menuitem", { name: "Change username" }),
    "the rest of the menu doesn't",
  ).not.toHaveAttribute("aria-disabled", "true");
  await admin.keyboard.press("Escape");

  await banner.getByRole("button", { name: "Confirm it's you" }).click();
  await expect(admin).toHaveURL(/\/confirm\?next=/);
  await admin.locator('input[autocomplete="current-password"]').fill(password);
  await admin.getByRole("button", { name: "Confirm" }).click();
  await expect(admin, "back on the same tab").toHaveURL(
    /\/admin\?tab=accounts$/,
  );
  await expect(banner, "with a recent sign-in").toHaveCount(0);
  await admin
    .locator(".dt-row", { hasText: `@${bea}` })
    .locator(`button[aria-label="Actions for @${bea}"]`)
    .click();
  await expect(
    menu.getByRole("menuitem", { name: "Make admin" }),
    "and the role change is open",
  ).not.toHaveAttribute("aria-disabled", "true");
});

// A space's webhooks the same way: adding one, editing it, turning it on
// or off and a new secret wait under the banner; testing and deleting
// don't, and confirming comes back to the same tab.
test("space webhooks ask to confirm it's you up front", async ({ browser }) => {
  const { suffix, tokens, space, password } = await seed();
  const hook = `relay${suffix}`;
  await createOutgoing(tokens.ada, space.id, hook);
  await ageSessions();
  const admin = await (await browser.newContext()).newPage();
  const page = `/s/${space.id}/settings?tab=integrations`;
  await signIn(admin, tokens.ada, page);

  const banner = admin.locator(".confirm-banner");
  await expect(banner, "an old sign-in is asked to confirm").toContainText(
    "Confirm it's you to add or change webhooks.",
  );
  const add = admin.getByRole("button", { name: "New outgoing webhook" });
  await expect(add, "a new webhook waits for it").toBeDisabled();
  const row = admin.locator(`[data-outgoing="${hook}"]`);
  await expect(
    row.getByRole("button", { name: "Turn off" }),
    "so does turning one off",
  ).toBeDisabled();
  await expect(
    row.getByRole("button", { name: "Test" }),
    "a test doesn't",
  ).toBeEnabled();
  await row.locator(`button[aria-label="Actions for ${hook}"]`).click();
  const menu = admin.locator(".dots-menu");
  for (const name of [/Edit/, /Rotate secret/]) {
    await expect(
      menu.getByRole("menuitem", { name }),
      "editing and a new secret wait",
    ).toHaveAttribute("aria-disabled", "true");
  }
  await expect(
    menu.getByRole("menuitem", { name: "Delete" }),
    "deleting doesn't",
  ).not.toHaveAttribute("aria-disabled", "true");
  await admin.keyboard.press("Escape");

  await banner.getByRole("button", { name: "Confirm it's you" }).click();
  await expect(admin).toHaveURL(/\/confirm\?next=/);
  await admin.locator('input[autocomplete="current-password"]').fill(password);
  await admin.getByRole("button", { name: "Confirm" }).click();
  await expect(admin, "back on the same tab").toHaveURL(
    new RegExp(`/s/${space.id}/settings\\?tab=integrations$`),
  );
  await expect(banner, "with a recent sign-in").toHaveCount(0);
  await expect(add, "and adding one is open").toBeEnabled();
});
