import type { BrowserContext } from "@playwright/test";
import { expect, seed, test } from "./lib";

// Forgot and reset password on the front door frame (STOOP-612). The
// suite's server sends no email, so it offers no reset and mints no link:
// the status flag and the reset RPCs are answered here. What the server
// does with a link is covered by the Go tests (internal/auth).

const AUTH = "**/stoop.auth.v1.AuthService";
const INSTANCE = "**/stoop.instance.v1.InstanceService";

// The real status, with reset links on.
const offerReset = (context: BrowserContext) =>
  context.route(`${INSTANCE}/GetInstanceStatus*`, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    await route.fulfill({
      response,
      json: { ...json, passwordResetAvailable: true },
    });
  });

test("forgot password asks for an address and says the same either way", async ({
  browser,
}) => {
  await seed({ users: ["ada"], channels: ["general"] });
  const context = await browser.newContext();
  await offerReset(context);
  const asked: string[] = [];
  await context.route(`${AUTH}/RequestPasswordReset`, async (route) => {
    asked.push(route.request().postDataJSON().email);
    await route.fulfill({ json: {} });
  });
  const page = await context.newPage();

  await page.goto("/forgot-password");
  const panel = page.locator(".front-door-panel");
  await expect(panel.locator("h2")).toHaveText("Forgot your password?");
  await expect(
    page.locator(".front-door-plate h1"),
    "the server's name is on the nameplate",
  ).toBeVisible();

  const email = page.getByLabel("Email address");
  await email.fill("not an address");
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(panel.locator(".field-error")).toHaveText(
    "Enter one email address, like casey@example.com.",
  );
  expect(asked, "nothing is sent for a malformed address").toEqual([]);

  await email.fill("  ada@example.com ");
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(panel.locator("h2")).toHaveText("Check your email.");
  await expect(panel).toContainText(
    "has the address ada@example.com, we've sent it a link.",
  );
  expect(asked, "the address is sent trimmed").toEqual(["ada@example.com"]);

  await panel.getByRole("link", { name: "Back to sign in" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("a reset link sets a new password, with one Show for both fields", async ({
  browser,
}) => {
  await seed({ users: ["ada"], channels: ["general"] });
  const context = await browser.newContext();
  await offerReset(context);
  const lookedUp: string[] = [];
  await context.route(`${AUTH}/GetPasswordReset`, async (route) => {
    lookedUp.push(route.request().postDataJSON().token);
    await route.fulfill({ json: { username: "ada" } });
  });
  const completed: Record<string, unknown>[] = [];
  await context.route(`${AUTH}/CompletePasswordReset`, async (route) => {
    completed.push(route.request().postDataJSON());
    await route.fulfill({ json: {} });
  });
  const page = await context.newPage();

  await page.goto("/reset-password?token=the-token");
  const panel = page.locator(".front-door-panel");
  await expect(panel.locator("h2")).toHaveText("Choose a new password");
  await expect(panel).toContainText("For @ada.");
  await expect(page, "the token leaves the address bar").toHaveURL(
    /\/reset-password$/,
  );
  expect(lookedUp).toEqual(["the-token"]);

  const fresh = page.getByLabel("New password", { exact: true });
  const confirm = page.getByLabel("Confirm new password");
  await expect(fresh).toHaveAttribute("type", "password");
  await expect(confirm).toHaveAttribute("type", "password");
  await panel.getByRole("button", { name: "Show password" }).click();
  await expect(fresh, "Show reveals the new password").toHaveAttribute(
    "type",
    "text",
  );
  await expect(confirm, "and its confirmation").toHaveAttribute("type", "text");
  await panel.getByRole("button", { name: "Hide password" }).click();
  await expect(fresh).toHaveAttribute("type", "password");
  await expect(confirm).toHaveAttribute("type", "password");

  await fresh.fill("a new password");
  await confirm.fill("another password");
  await panel.getByRole("button", { name: "Set new password" }).click();
  await expect(panel.locator(".field-error")).toHaveText(
    "The two new passwords don't match.",
  );
  expect(completed, "a mismatch is caught before sending").toEqual([]);

  await confirm.fill("a new password");
  await panel.getByLabel(/Also revoke my access tokens/).check();
  await panel.getByRole("button", { name: "Set new password" }).click();
  await expect(panel.locator("h2")).toHaveText("Password changed.");
  await expect(panel).toContainText("The password for @ada was changed.");
  expect(completed).toEqual([
    {
      token: "the-token",
      newPassword: "a new password",
      revokePersonalTokens: true,
    },
  ]);

  await panel.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("a spent or missing reset link points to a new one", async ({
  browser,
}) => {
  await seed({ users: ["ada"], channels: ["general"] });
  const context = await browser.newContext();
  await offerReset(context);
  await context.route(`${AUTH}/GetPasswordReset`, (route) =>
    route.fulfill({
      status: 400,
      json: { code: "failed_precondition", message: "spent" },
    }),
  );
  const page = await context.newPage();

  await page.goto("/reset-password?token=used-up");
  const panel = page.locator(".front-door-panel");
  await expect(panel.locator("h2")).toHaveText("This link won't work.");
  await expect(panel.locator(".error")).toHaveText(
    "This link has expired or was already used.",
  );

  await page.goto("/reset-password");
  await expect(panel.locator("h2")).toHaveText("This link won't work.");
  await expect(panel).toContainText("Open the link from your email again.");
  await panel.getByRole("link", { name: "Send a new link" }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(panel.locator("h2")).toHaveText("Forgot your password?");
});

test("a link spent while the form was open points to a new one", async ({
  browser,
}) => {
  await seed({ users: ["ada"], channels: ["general"] });
  const context = await browser.newContext();
  await offerReset(context);
  await context.route(`${AUTH}/GetPasswordReset`, (route) =>
    route.fulfill({ json: { username: "ada" } }),
  );
  await context.route(`${AUTH}/CompletePasswordReset`, (route) =>
    route.fulfill({
      status: 400,
      json: { code: "failed_precondition", message: "spent" },
    }),
  );
  const page = await context.newPage();

  await page.goto("/reset-password?token=the-token");
  const panel = page.locator(".front-door-panel");
  await expect(panel.locator("h2")).toHaveText("Choose a new password");
  await page.getByLabel("New password", { exact: true }).fill("a new password");
  await page.getByLabel("Confirm new password").fill("a new password");
  await panel.getByRole("button", { name: "Set new password" }).click();
  await expect(panel.locator("h2")).toHaveText("This link won't work.");
  await expect(panel.getByRole("alert")).toHaveText(
    "This link has expired or was already used.",
  );
  await expect(
    panel.getByRole("link", { name: "Send a new link" }),
  ).toBeVisible();
});

test("a failed lookup can be tried again with the token kept in memory", async ({
  browser,
}) => {
  await seed({ users: ["ada"], channels: ["general"] });
  const context = await browser.newContext();
  await offerReset(context);
  const lookedUp: string[] = [];
  await context.route(`${AUTH}/GetPasswordReset`, async (route) => {
    lookedUp.push(route.request().postDataJSON().token);
    if (lookedUp.length === 1) {
      await route.fulfill({
        status: 500,
        json: { code: "internal", message: "internal error" },
      });
    } else {
      await route.fulfill({ json: { username: "ada" } });
    }
  });
  const page = await context.newPage();

  await page.goto("/reset-password?token=the-token");
  const panel = page.locator(".front-door-panel");
  await expect(panel.locator("h2")).toHaveText("Choose a new password");
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(page, "the token has left the address bar").toHaveURL(
    /\/reset-password$/,
  );

  await panel.getByRole("button", { name: "Try again" }).click();
  await expect(panel).toContainText("For @ada.");
  await expect(page.getByLabel("New password", { exact: true })).toBeVisible();
  expect(lookedUp, "the second lookup still carried the token").toEqual([
    "the-token",
    "the-token",
  ]);
});

test("forgot password says so when the server can't send links", async ({
  page,
}) => {
  await seed({ users: ["ada"], channels: ["general"] });
  // The suite's server has no email, so this is its real answer.
  await page.goto("/forgot-password");
  const panel = page.locator(".front-door-panel");
  await expect(panel.locator("h2")).toHaveText("Forgot your password?");
  await expect(panel).toContainText(
    "This server can't send password reset links.",
  );
  await expect(page.getByLabel("Email address")).toHaveCount(0);
  await expect(
    panel.getByRole("link", { name: "Back to sign in" }),
  ).toBeVisible();
});

test("forgot password settles on an error when the status won't load", async ({
  browser,
}) => {
  await seed({ users: ["ada"], channels: ["general"] });
  const context = await browser.newContext();
  let asked = 0;
  await context.route(`${INSTANCE}/GetInstanceStatus*`, (route) => {
    asked++;
    return route.abort();
  });
  const page = await context.newPage();

  await page.goto("/forgot-password");
  const panel = page.locator(".front-door-panel");
  // The query retries with backoff before it gives up.
  await expect(panel.getByRole("alert")).toBeVisible({ timeout: 20_000 });
  await expect(panel.locator("h2")).toHaveText("Forgot your password?");
  await expect(
    panel.getByRole("link", { name: "Back to sign in" }),
  ).toBeVisible();

  // It stays there: nothing remounts and asks again. An assertion that
  // nothing changed, so it waits a fixed time rather than polling.
  const settled = asked;
  await page.waitForTimeout(10_000);
  await expect(panel.getByRole("alert")).toBeVisible();
  expect(asked, "no further status requests after the error").toBe(settled);
});
