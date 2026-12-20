import type { Page } from "@playwright/test";
import {
  acceptDialog,
  expect,
  pastGate,
  pastTerms,
  reload,
  skipReachability,
  test,
} from "./lib";

const atPath = (p: Page, want: string, message: string) =>
  expect.poll(() => new URL(p.url()).pathname, { message }).toBe(want);

// The Server tab's two forms, Identity and Access, each have a Save: a
// field's new value only takes effect once the Save of the form holding it
// is clicked, and "Saved." says the round trip is over.
const saveServer = async (p: Page, field: string) => {
  const form = p.locator("form", { has: p.locator(field) });
  await form.locator(".setting-actions button.primary").click();
  await expect(form.locator(".setting-actions .hint")).toHaveText("Saved.");
};
const saveIdentity = (p: Page) => saveServer(p, "#instance-name");
const saveAccess = (p: Page) => saveServer(p, "#registration-policy");

// Who may create an account (invite, open, closed), who may create
// spaces, and the admin's account list — deactivate, rename while
// deactivated, reactivate, and the row that is the admin's own.
// Ported from web/e2e/registration.mjs (STOOP-238). Deliberately unseeded:
// the registration policy is the subject, and the wizard below is the
// only way an empty instance gets its admin.
test("registration policy, invites and accounts", async ({ browser }) => {
  const suffix = String(Date.now() % 1000000);
  const password = "correct horse battery";
  const codeField = (p: Page) =>
    p.locator('input[placeholder="From the person who invited you"]');

  // Admin sets up; grabs the invite link.
  const A = await (await browser.newContext()).newPage();
  await A.goto("/");
  await expect(A, "expected a fresh instance").toHaveURL(/\/setup$/);
  await A.locator('input[autocomplete="username"]').fill(`ada${suffix}`);
  await A.getByLabel("Password", { exact: true }).fill(password);
  await A.getByLabel("Confirm password").fill(password);
  await A.locator('button[type="submit"]').click();
  await A.getByLabel("Space name").fill("Stoop HQ");
  await A.locator('button[type="submit"]').click();
  await skipReachability(A);
  const link = await A.locator(".link-box code").innerText();
  await A.getByRole("button", { name: "Go to Stoop HQ" }).click();
  await pastTerms(A);
  await expect(
    A.locator('a[aria-label="Server admin"]'),
    "admin sees the Server admin pill",
  ).toBeVisible();

  // Default policy is invite: an anonymous visitor must supply a code.
  const B = await (await browser.newContext()).newPage();
  await B.goto("/login");
  await B.locator("button.link").click();
  await expect(
    codeField(B),
    "invite policy: create-account form asks for a code",
  ).toBeVisible();
  await B.locator('input[autocomplete="username"]').fill(`walkin${suffix}`);
  await B.getByLabel("Password", { exact: true }).fill(password);
  await B.getByLabel("Confirm password").fill(password);
  await codeField(B).fill("nope1234ab");
  await B.locator('button[type="submit"]').click();
  await expect(
    B.locator("p.error"),
    "bad code rejected with a clear error",
  ).toHaveText("invite not found");

  // Via the link: the code is not asked for, but it is sent on register;
  // the account lands in the space.
  await B.goto(link);
  await pastGate(B);
  await B.locator('input[autocomplete="username"]').fill(`bea${suffix}`);
  await expect(codeField(B), "a join link's code is not asked for").toHaveCount(
    0,
  );
  await B.getByLabel("Password", { exact: true }).fill(password);
  await B.getByLabel("Confirm password").fill(password);
  const registered = B.waitForRequest((request) =>
    request.url().endsWith("/Register"),
  );
  await B.locator('button[type="submit"]').click();
  expect(
    (await registered).postDataJSON().inviteCode,
    "…but the link's code is sent on register",
  ).toBe(new URL(link, "http://stoop.invalid").pathname.split("/").pop());
  await pastTerms(B);
  await expect(
    B.locator(".space-name"),
    "invited signup lands in the space",
  ).toHaveText("Stoop HQ");
  await expect(B, "on the space's own address").toHaveURL(/\/s\//);

  // Admin page: the account list holds real accounts only.
  await A.locator('a[aria-label="Server admin"]').click();
  await atPath(A, "/admin", "the pill opens /admin");
  await A.locator('.settings-tab[data-tab="accounts"]').click();
  const users = A.locator(".accounts-section .dt");
  await expect(users, "the admin is listed").toContainText(`@ada${suffix}`);
  await expect(users, "the invited account is listed").toContainText(
    `@bea${suffix}`,
  );
  await expect(
    users,
    "the rejected signup never became an account",
  ).not.toContainText(`@walkin${suffix}`);

  // The server's name is the tab's title everywhere, saved through the
  // Identity form, and still there after a reload.
  await A.locator('.settings-tab[data-tab="server"]').click();
  expect(await A.title(), "the tab has a title").not.toBe("");
  await A.locator("#instance-name").fill(`Stoop HQ ${suffix}`);
  await saveIdentity(A);
  await expect(A, "saved server name becomes the tab title").toHaveTitle(
    `Stoop HQ ${suffix}`,
  );
  await reload(A);
  await expect(A, "server name persists across reload").toHaveTitle(
    `Stoop HQ ${suffix}`,
  );

  // Open → anonymous signup works without a code.
  await A.locator('select[name="registration-policy"]').selectOption("1");
  await saveAccess(A);
  const C = await (await browser.newContext()).newPage();
  await C.goto("/login");
  await C.locator("button.link").click();
  await C.getByRole("button", { name: "Create account" }).waitFor();
  await expect(codeField(C), "open policy: no code field").toHaveCount(0);
  await C.locator('input[autocomplete="username"]').fill(`cal${suffix}`);
  await C.getByLabel("Password", { exact: true }).fill(password);
  await C.getByLabel("Confirm password").fill("correct horse batterx");
  await C.locator('button[type="submit"]').click();
  await expect(
    C.locator(".field-error"),
    "a second password that differs is refused beside its field",
  ).toHaveText("The passwords don't match.");
  await C.getByLabel("Confirm password").fill(password);
  await C.locator('button[type="submit"]').click();
  await pastTerms(C);
  await atPath(C, "/", "open signup works and lands home");
  await C.locator(".space-pill.avatar").waitFor();
  const addSpace = C.locator('button[aria-label="Add a space"]');
  await expect(
    addSpace,
    "member can't create spaces by default (the button only joins)",
  ).toHaveAttribute("aria-haspopup", "dialog");

  // Closed → no create-account option at all.
  await A.locator('select[name="registration-policy"]').selectOption("3");
  await saveAccess(A);
  const D = await (await browser.newContext()).newPage();
  await D.goto("/login");
  await expect(D.locator("#root"), "closed policy says so").toContainText(
    "isn't accepting new accounts",
  );
  await expect(
    D.locator("button.link"),
    "closed policy hides create-account",
  ).toHaveCount(0);

  // Policy survives a reload of the admin (persisted), then back to invite.
  await reload(A);
  await expect(
    A.locator('select[name="registration-policy"]'),
    "policy persisted across reload",
  ).toHaveValue("3");
  await A.locator('select[name="registration-policy"]').selectOption("2");
  await saveAccess(A);

  // Deactivate cal: C's session dies; reactivate: can log in again.
  await A.locator('.settings-tab[data-tab="accounts"]').click();
  const calMenu = A.locator(`button[aria-label="Actions for @cal${suffix}"]`);
  const calRow = A.locator(".dt-row", { hasText: `@cal${suffix}` });
  // The menu closes on any scroll, so scroll before the click rather than
  // with it.
  await calMenu.scrollIntoViewIfNeeded();
  await calMenu.click();
  await A.getByRole("menuitem", { name: "Deactivate" }).click();
  await acceptDialog(A);
  await reload(C);
  await atPath(C, "/login", "deactivated user bounced to login");
  await C.locator('input[autocomplete="username"]').fill(`cal${suffix}`);
  await C.locator('input[type="password"]').fill(password);
  await C.locator('button[type="submit"]').click();
  await expect(
    C.locator("p.error"),
    "deactivated login refused with a clear error",
  ).toContainText("deactivated");

  await reload(A);
  await expect(
    calRow,
    "admin list marks the account deactivated",
  ).toContainText("deactivated");
  // A deactivated person can be renamed, which frees their username; the
  // field starts on the name they have.
  await calMenu.scrollIntoViewIfNeeded();
  await calMenu.click();
  await expect(
    A.locator(".dots-menu button"),
    "a deactivated person offers Reactivate and Change username",
  ).toHaveText(["Reactivate", "Change username"]);
  await A.getByRole("menuitem", { name: "Change username" }).click();
  await expect(
    A.locator(".modal[data-dialog] input"),
    "the rename starts on their username",
  ).toHaveValue(`cal${suffix}`);
  await acceptDialog(A, `cam${suffix}`);
  const camMenu = A.locator(`button[aria-label="Actions for @cam${suffix}"]`);
  const camRow = A.locator(".dt-row", { hasText: `@cam${suffix}` });
  await expect(camRow, "renamed and still deactivated").toContainText(
    "deactivated",
  );
  await camMenu.scrollIntoViewIfNeeded();
  await camMenu.click();
  await A.getByRole("menuitem", { name: "Reactivate" }).click();
  await expect(camRow).not.toContainText("deactivated");
  await C.locator('input[autocomplete="username"]').fill(`cam${suffix}`);
  await C.locator('button[type="submit"]').click();
  await expect(
    C,
    "reactivated user logs in with the new username",
  ).not.toHaveURL(/\/login/);

  // An admin's own row offers no actions.
  await expect(
    A.locator(".accounts-section .dt"),
    "own row is marked 'you'",
  ).toContainText("you");
});
