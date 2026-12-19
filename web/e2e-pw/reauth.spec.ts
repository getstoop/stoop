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
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, "/admin?tab=integrations");

  const banner = A.locator(".confirm-banner");
  await expect(banner, "an old sign-in is asked to confirm").toContainText(
    "Confirm it's you to add bots, tokens or webhooks.",
  );
  await expect(
    A.getByRole("button", { name: "New bot" }),
    "a new bot waits for it",
  ).toBeDisabled();
  await expect(
    A.locator("#webhooks-outgoing"),
    "the switches don't",
  ).toBeEnabled();

  await A.locator('.settings-tab[data-tab="login"]').click();
  await expect(banner).toContainText(
    "Confirm it's you to change login settings.",
  );
  const providers = A.locator(".card:has([data-add-provider])");
  await expect(providers, "login providers wait, dimmed").toHaveCSS(
    "opacity",
    "0.5",
  );
  expect(
    await providers.evaluate((el) => (el as HTMLElement).inert),
    "and can't be reached",
  ).toBe(true);
  await expect(
    A.locator("select#password-sign-in"),
    "password sign-in doesn't wait",
  ).toBeEnabled();

  await A.locator('.settings-tab[data-tab="email"]').click();
  await expect(banner).toContainText(
    "Confirm it's you to change email settings.",
  );
  const mail = A.locator(".email-settings");
  await expect(mail, "the mail settings wait, dimmed").toHaveCSS(
    "opacity",
    "0.5",
  );
  await expect(
    mail.getByRole("button", { name: "Save" }),
    "Save with them",
  ).toBeDisabled();

  await A.locator('.settings-tab[data-tab="accounts"]').click();
  await expect(banner).toContainText(
    "Confirm it's you to change roles or reset passwords.",
  );
  const bea = `bea${suffix}`;
  await A.locator(".dt-row", { hasText: `@${bea}` })
    .locator(`button[aria-label="Actions for @${bea}"]`)
    .click();
  const menu = A.locator(".dots-menu");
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
  await A.keyboard.press("Escape");

  await banner.getByRole("button", { name: "Confirm it's you" }).click();
  await expect(A).toHaveURL(/\/confirm\?next=/);
  await A.locator('input[autocomplete="current-password"]').fill(password);
  await A.getByRole("button", { name: "Confirm" }).click();
  await expect(A, "back on the same tab").toHaveURL(/\/admin\?tab=accounts$/);
  await expect(banner, "with a recent sign-in").toHaveCount(0);
  await A.locator(".dt-row", { hasText: `@${bea}` })
    .locator(`button[aria-label="Actions for @${bea}"]`)
    .click();
  await expect(
    menu.getByRole("menuitem", { name: "Make admin" }),
    "and the role change is open",
  ).not.toHaveAttribute("aria-disabled", "true");
});
