import pg from "pg";
import {
  acceptDialog,
  expect,
  pastGate,
  reload,
  seed,
  signIn,
  test,
} from "./lib";

// Require an email address (STOOP-652): the Server admin switch, and a new
// account held at the email step until its address is confirmed.
//
// The suite's server has no mail server and no public URL, so it can't
// send links and the switch can't be turned on. The spec saves both
// straight into the settings, as an admin would have on the Email and
// Hosting tabs: email on, with a host nothing listens on, so the link is
// queued and never delivered. Opening the link is then done in the
// database, as ConfirmEmail would: what the link's page does is covered by
// the Go tests (internal/app). Everything between, the hold included, is
// the real server's.

const DB =
  process.env.STOOP_E2E_DATABASE_URL ??
  "postgres://stoop:stoop@localhost:5440/stoop?sslmode=disable";

async function sql(text: string, values: unknown[] = []) {
  const client = new pg.Client({ connectionString: DB });
  await client.connect();
  try {
    await client.query(text, values);
  } finally {
    await client.end();
  }
}

// What the Email tab and the Hosting tab save; the public URL is this
// server's own address, so links would point back here.
async function serverSendsLinks(publicURL: string) {
  await sql(
    `INSERT INTO instance_settings (key, value) VALUES
       ('smtp', $1::jsonb), ('public_url', to_jsonb($2::text))
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [
      JSON.stringify({
        enabled: true,
        host: "127.0.0.1",
        port: 2525,
        security: "none",
        from_address: "stoop@example.com",
        hourly_limit: 100,
      }),
      publicURL,
    ],
  );
}

// What opening the confirmation link does to the account.
async function linkOpened(username: string) {
  await sql(
    `UPDATE users SET email = pending_email, email_confirmed_at = now(),
       pending_email = NULL, pending_email_at = NULL
     WHERE username = $1`,
    [username],
  );
}

test("a required address holds a new account at the email step until it is confirmed", async ({
  browser,
}) => {
  const { suffix, tokens, invite } = await seed({
    users: ["ada", "bea"],
    channels: ["general"],
    invite: true,
  });

  // Ada, the server admin: the switch waits for the server to send links.
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, "/admin?tab=accounts");
  const toggle = A.getByRole("switch", { name: "Require an email address" });
  await expect(toggle, "off by default").not.toBeChecked();
  await expect(toggle, "held until the server sends email").toBeDisabled();
  await expect(A.locator(".require-email-note")).toContainText(
    "This server doesn't send email yet.",
  );

  await serverSendsLinks(new URL(A.url()).origin);
  await reload(A);
  await expect(toggle).toBeEnabled();
  await expect(A.locator(".require-email-note")).toHaveCount(0);

  // Turning it on asks first.
  await toggle.click();
  await expect(A.locator(".modal[data-dialog]")).toContainText(
    "People without a confirmed email address will be asked for one",
  );
  await acceptDialog(A);
  await expect(toggle).toBeChecked();

  // Cal signs up through the invite: past the terms, onto the email step.
  const C = await (await browser.newContext()).newPage();
  const password = "correct horse battery";
  await C.goto(invite.url);
  await pastGate(C);
  await C.locator('input[autocomplete="username"]').fill(`cal${suffix}`);
  await C.getByLabel("Password", { exact: true }).fill(password);
  await C.getByLabel("Confirm password").fill(password);
  await C.locator('button[type="submit"]').click();
  await C.locator(".terms-gate button.primary").click();

  const step = C.locator(".email-gate");
  await expect(step.locator("h2")).toHaveText("Email address");
  await expect(step, "the app stays unmounted behind it").toBeVisible();
  await expect(C.locator(".app-shell")).toHaveCount(0);

  await C.getByLabel("Email address").fill(`cal${suffix}@example.com`);
  await step.getByRole("button", { name: "Send link" }).click();
  await expect(step.locator("h2")).toHaveText("Check your email");
  await expect(step).toContainText(
    `Open the link sent to cal${suffix}@example.com`,
  );

  // Use a different address goes back to the field.
  await step.getByRole("button", { name: "Use a different address" }).click();
  await expect(C.getByLabel("Email address")).toBeVisible();
  await C.getByLabel("Email address").fill(`cal.${suffix}@example.com`);
  await step.getByRole("button", { name: "Send link" }).click();
  await expect(step).toContainText(
    `Open the link sent to cal.${suffix}@example.com`,
  );

  // The link is opened elsewhere; coming back to the tab lets the app in.
  await linkOpened(`cal${suffix}`);
  await C.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(step).toHaveCount(0);
  await C.locator(".status-icon.connected").waitFor({ state: "attached" });

  // Bea, a member from before the rule, is held too. Her link is opened
  // on another device: the step notices by itself, with no focus event.
  const B = await (await browser.newContext()).newPage();
  await signIn(B, tokens.bea);
  const held = B.locator(".email-gate");
  await B.getByLabel("Email address").fill(`bea${suffix}@example.com`);
  await held.getByRole("button", { name: "Send link" }).click();
  await expect(held.locator("h2")).toHaveText("Check your email");
  await linkOpened(`bea${suffix}`);
  await expect(held, "asked again within a few seconds").toHaveCount(0, {
    timeout: 20_000,
  });
  await B.locator(".status-icon.connected").waitFor({ state: "attached" });

  // While the rule applies to Cal, the address can be changed, not removed.
  await C.goto("/profile?tab=security");
  const card = C.locator("section.email-section");
  await expect(card).toContainText(`cal.${suffix}@example.com`);
  await expect(card.getByRole("button", { name: "Change" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Remove" })).toHaveCount(0);
});
