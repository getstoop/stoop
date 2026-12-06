import type { Page } from "@playwright/test";
import { TERMS, TERMS_VERSION } from "../src/core/terms";
import { expect, gotoShared, live, pastTerms, reload, seed, test } from "./lib";

// The terms gate (STOOP-629): an account that has accepted nothing meets
// the terms of use in place of the app, and nothing of the app runs
// behind them. Seeded people never see it (seed() accepts for them), so
// the accounts here are made through the invite form.
test("a new account accepts the terms once; declining logs out", async ({
  browser,
}) => {
  const { suffix, invite, password } = await seed({
    users: ["ada"],
    invite: true,
  });

  const register = async (page: Page, username: string) => {
    await gotoShared(page, invite.url);
    await page.locator('input[autocomplete="username"]').fill(username);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByLabel("Confirm password").fill(password);
    await page.locator('button[type="submit"]').click();
  };
  const gate = (page: Page) => page.locator(".terms-gate");

  // ---- B: meets the gate, accepts, and is not asked again.
  const B = await (await browser.newContext()).newPage();
  let sockets = 0;
  B.on("websocket", () => {
    sockets += 1;
  });
  await register(B, `bea${suffix}`);
  await expect(
    gate(B).getByRole("heading", { name: "Terms of use" }),
    "a new account is shown the terms",
  ).toBeVisible();
  // Read from the terms file, so new wording does not break the spec.
  const firstHeading = TERMS.sections[0].heading;
  await expect(
    gate(B).locator(".terms-box"),
    "the gate shows the bundled terms",
  ).toContainText(firstHeading);
  await expect(B.locator(".app-shell"), "no app behind the gate").toHaveCount(
    0,
  );
  // Not polled: this must still be true after the page has had its time.
  await B.waitForTimeout(1000);
  expect(sockets, "realtime has not started behind the gate").toBe(0);

  await pastTerms(B);
  await expect(B.locator(".space-name"), "accepting opens the app").toHaveText(
    "Stoop HQ",
  );
  expect(sockets, "realtime starts once accepted").toBeGreaterThan(0);

  await reload(B);
  await expect(B.locator(".space-name")).toHaveText("Stoop HQ");
  await expect(gate(B), "not asked again after a reload").toHaveCount(0);

  // The terms can be read again in account settings, with nothing to press.
  await B.goto("/profile?tab=terms");
  await live(B);
  await expect(B.locator(".settings-title")).toHaveText("Terms of use");
  const again = B.locator(".terms-read");
  await expect(again).toContainText(`Version ${TERMS_VERSION}`);
  await expect(again).toContainText(firstHeading);
  await expect(again.locator("button")).toHaveCount(0);

  // ---- C: declines, is logged out, and meets the gate again on return.
  const C = await (await browser.newContext()).newPage();
  await register(C, `cal${suffix}`);
  await gate(C).getByRole("button", { name: "Decline and log out" }).click();
  await expect(C, "declining lands on the login page").toHaveURL(/\/login/);
  await C.goto("/");
  await expect(C, "…signed out").toHaveURL(/\/login/);

  await C.locator('input[autocomplete="username"]').fill(`cal${suffix}`);
  await C.locator('input[type="password"]').fill(password);
  await C.locator('button[type="submit"]').click();
  await expect(
    gate(C).getByRole("heading", { name: "Terms of use" }),
    "declining recorded nothing: the gate is back",
  ).toBeVisible();
});
