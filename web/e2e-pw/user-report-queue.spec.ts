import { BASE, SESSION_COOKIE } from "../e2e/seed.mjs";
import { acceptDialog, expect, seed, signIn, test } from "./lib";

// A ChatService call as the token's account; a refusal fails the spec.
async function rpc(proc: string, body: object, token: string) {
  const answer = await fetch(`${BASE}/stoop.chat.v1.ChatService/${proc}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  expect(answer.ok, `${proc} answered`).toBe(true);
}

// The server admins' queue of reports about people (STOOP-639): a report
// shows in Server admin → Reports with its count on the tab and a dot on
// the rail; Dismiss closes it; Deactivate asks first, signs the person
// out and moves the case to Closed, where the account can be turned back
// on; someone who is not an admin has no Reports tab. The reports are
// filed through the API: the dialog that files them is not this spec's.
test("reports about people reach the server admins", async ({ browser }) => {
  const { suffix, tokens, ids } = await seed({
    users: ["ada", "bea", "cal", "dee"],
  });
  const cal = `cal${suffix}`;
  await rpc(
    "ReportUser",
    {
      userId: ids.cal,
      reason: "REPORT_REASON_HARASSMENT",
      note: "Keeps messaging me after I asked them to stop.",
    },
    tokens.bea,
  );
  await rpc(
    "ReportUser",
    { userId: ids.dee, reason: "REPORT_REASON_OTHER" },
    tokens.bea,
  );

  // Dee then deletes their own account; the case about them stays open.
  const deleted = await fetch(
    `${BASE}/stoop.auth.v1.AuthService/DeleteAccount`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `${SESSION_COOKIE}=${tokens.dee}`,
      },
      body: "{}",
    },
  );
  expect(deleted.ok, "DeleteAccount answered").toBe(true);

  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, "/admin?tab=reports");
  const tab = A.locator('.settings-tab[data-tab="reports"]');
  await expect(tab, "the tab counts the open cases").toContainText("2");
  await expect(
    A.locator('a[aria-label^="Server admin"] .pill-dot.danger'),
    "the rail's Server admin entry has a danger dot",
  ).toHaveCount(1);
  await expect(A.getByRole("button", { name: "Open · 2" })).toBeVisible();

  // The card says who, why and by whom, and has no history to show.
  const card = A.locator(`[aria-label="Report on cal${suffix}"]`);
  await expect(card).toContainText(`@${cal}`);
  await expect(card).toContainText("Reported by 1 person");
  await expect(card).toContainText(`bea${suffix}`);
  await expect(card).toContainText("Harassment or bullying");
  await expect(card).toContainText("Keeps messaging me after I asked them");
  await expect(card.getByText("Earlier reports")).toHaveCount(0);

  // A deleted account's case says so and leaves only Dismiss.
  const dee = A.locator(`[aria-label="Report on dee${suffix}"]`);
  await expect(dee.locator(".user-report-who .badge")).toHaveText("deleted");
  await expect(dee).toContainText("This account was deleted.");
  await expect(dee.getByText("View profile")).toHaveCount(0);
  await expect(
    dee.getByRole("button", { name: "Deactivate account" }),
  ).toHaveCount(0);

  // Dismiss needs no confirmation.
  await dee.getByRole("button", { name: "Dismiss" }).click();
  await expect(dee).toHaveCount(0);
  await expect(A.getByRole("button", { name: "Open · 1" })).toBeVisible();
  await expect(tab).toContainText("1");

  // Deactivate asks first; declining leaves the case.
  await card.getByRole("button", { name: "Deactivate account" }).click();
  await expect(A.locator(".modal")).toContainText(`Deactivate @${cal}?`);
  await A.locator(".modal").getByRole("button", { name: "Cancel" }).click();
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Deactivate account" }).click();
  await acceptDialog(A);
  await expect(card, "the case leaves the open list").toHaveCount(0);
  await expect(A.getByText("Nothing is waiting for review.")).toBeVisible();
  await expect(tab.locator(".channel-badge")).toHaveCount(0);
  await expect(
    A.locator('a[aria-label^="Server admin"] .pill-dot'),
    "no dot once nothing waits",
  ).toHaveCount(0);

  // They are signed out.
  const after = await fetch(`${BASE}/stoop.chat.v1.ChatService/ListSpaces`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${tokens.cal}`,
    },
    body: "{}",
  });
  expect(after.ok, "the deactivated account's session is gone").toBe(false);

  // Closed: both cases, how each ended, and who reported them.
  await A.getByRole("button", { name: "Closed" }).click();
  const deactivated = A.locator(".dt-row", { hasText: `@${cal}` });
  await expect(deactivated).toContainText("Deactivated");
  await expect(
    A.locator(".dt-row", { hasText: `@dee${suffix}` }),
  ).toContainText("Dismissed");
  await deactivated.locator(".dt-expander").click();
  const detail = A.locator(".dt-detail");
  await expect(detail).toContainText("can't log in");
  await expect(detail).toContainText(`bea${suffix}`);

  // Reactivate from there.
  await detail.getByRole("button", { name: "Reactivate account" }).click();
  await expect(detail).toContainText("Reactivated since.");
  await expect(
    detail.getByRole("button", { name: "Reactivate account" }),
  ).toHaveCount(0);

  // Someone who is not an admin has no Reports tab, and no page.
  const B = await (await browser.newContext()).newPage();
  await signIn(B, tokens.bea, "/admin?tab=reports");
  await expect(B).not.toHaveURL(/\/admin/);
  await expect(B.locator('a[aria-label^="Server admin"]')).toHaveCount(0);
});
