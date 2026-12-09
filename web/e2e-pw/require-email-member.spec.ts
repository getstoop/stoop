import type { Page } from "@playwright/test";
import {
  acceptDialog,
  ageSessions,
  channelLink,
  emailLinkOpened,
  expect,
  seed,
  serverSendsLinks,
  signIn,
  test,
} from "./lib";

// Require an email address (STOOP-652), for someone who was a member
// before the rule: the app they have open gives way to the email step,
// and a sign-in older than the recent-sign-in window confirms it's them
// before it may add an address. require-email.spec.ts covers the switch
// and a new account; the rules are covered over HTTP by the Go tests
// (internal/app, internal/auth).
//
// As there, the server is set up to send links by saving the settings
// (serverSendsLinks) and the link is opened in the database
// (emailLinkOpened). The step then hears of it the way it does when the
// person comes back to its tab: on the window's focus event.

const step = (page: Page) => page.locator(".email-gate");

// The link is opened elsewhere; coming back to the tab lets the app in.
async function comesBackConfirmed(page: Page, username: string) {
  await emailLinkOpened(username);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(step(page)).toHaveCount(0);
  await expect(page.locator(".app-shell")).toBeVisible();
  await page.locator(".status-icon.connected").waitFor({ state: "attached" });
}

test("the rule turned on takes the open app to the email step until the address is confirmed", async ({
  browser,
}) => {
  const { suffix, tokens } = await seed({
    users: ["ada", "bea"],
    channels: ["general", "random"],
  });
  await serverSendsLinks();

  // Bea, a member with no address, is in the app.
  const B = await (await browser.newContext()).newPage();
  await signIn(B, tokens.bea);
  await expect(channelLink(B, "random")).toBeVisible();
  await expect(step(B)).toHaveCount(0);

  // Ada, the server admin, turns the rule on.
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, "/admin?tab=accounts");
  const toggle = A.getByRole("switch", { name: "Require an email address" });
  await toggle.click();
  await acceptDialog(A);
  await expect(toggle).toBeChecked();

  // Bea's app hears of it when it next asks the server for something
  // (or, left idle, when its socket is closed at the next ping, up to 30
  // seconds on): the refusal brings up the step in place of the app.
  await channelLink(B, "random").click();
  await expect(step(B).locator("h2")).toHaveText("Email address");
  await expect(B.locator(".app-shell"), "the app is gone").toHaveCount(0);

  // She signed in a moment ago, so the address form is right there.
  const address = `bea${suffix}@example.com`;
  await B.getByLabel("Email address").fill(address);
  await step(B).getByRole("button", { name: "Send link" }).click();
  await expect(step(B).locator("h2")).toHaveText("Check your email");
  await expect(step(B)).toContainText(`Open the link sent to ${address}`);

  await comesBackConfirmed(B, `bea${suffix}`);
  await expect(channelLink(B, "random"), "the app is back").toBeVisible();
});

test("an old sign-in confirms it's them at the email step before adding an address", async ({
  browser,
}) => {
  const { suffix, tokens, password } = await seed({
    users: ["ada", "bea"],
    channels: ["general"],
  });
  await serverSendsLinks({ requireEmail: true });
  await ageSessions();

  // Bea signed in more than half an hour ago: the step has no address
  // form for her yet.
  const B = await (await browser.newContext()).newPage();
  await signIn(B, tokens.bea);
  await expect(step(B).locator("h2")).toHaveText("Email address");
  await expect(step(B)).toContainText(
    "Confirm it's you to add an email address.",
  );
  await expect(B.getByLabel("Email address")).toHaveCount(0);
  await expect(B.locator(".app-shell")).toHaveCount(0);

  // The confirm page takes her password and brings her back to the step,
  // now on the form.
  await step(B).getByRole("button", { name: "Confirm it's you" }).click();
  await expect(B).toHaveURL(/\/confirm\?next=/);
  await expect(
    B.getByRole("heading", { name: "Confirm it's you" }),
  ).toBeVisible();
  await B.locator('input[autocomplete="current-password"]').fill(password);
  await B.getByRole("button", { name: "Confirm", exact: true }).click();

  await expect(step(B).locator("h2")).toHaveText("Email address");
  await expect(B.getByLabel("Email address")).toBeVisible();
  await expect(
    step(B).getByRole("button", { name: "Confirm it's you" }),
  ).toHaveCount(0);

  const address = `bea${suffix}@example.com`;
  await B.getByLabel("Email address").fill(address);
  await step(B).getByRole("button", { name: "Send link" }).click();
  await expect(step(B).locator("h2")).toHaveText("Check your email");
  await expect(step(B)).toContainText(`Open the link sent to ${address}`);

  await comesBackConfirmed(B, `bea${suffix}`);
  await expect(channelLink(B, "general")).toBeVisible();
});
