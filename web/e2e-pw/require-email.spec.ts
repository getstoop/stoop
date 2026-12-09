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
// the real server's. The second test is the exception: it opens the page
// on a link stored in the database, for the one refusal the page treats
// differently, an address another account holds.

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

// A link waiting for `username` to an address `holder` has confirmed, as
// if both had asked and the holder's link was opened first. Returns the
// path of the waiting link's page.
async function linkToTakenAddress(
  username: string,
  holder: string,
  address: string,
) {
  const token = `taken-${username}-${Date.now()}`;
  await sql(
    "UPDATE users SET email = $2, email_confirmed_at = now() WHERE username = $1",
    [holder, address],
  );
  await sql(
    "UPDATE users SET pending_email = $2, pending_email_at = now() WHERE username = $1",
    [username, address],
  );
  await sql(
    `INSERT INTO email_tokens (id, user_id, purpose, token_hash, address, expires_at)
     SELECT gen_random_uuid(), id, 'confirm_email',
            sha256(convert_to($3, 'UTF8')), $2, now() + interval '1 hour'
     FROM users WHERE username = $1`,
    [username, address, token],
  );
  return `/confirm-email?token=${token}`;
}

async function requireEmail(on: boolean) {
  await sql(
    `INSERT INTO instance_settings (key, value) VALUES ('require_email', to_jsonb($1::boolean))
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [on],
  );
}

test("a link to an address another account holds leaves a way to another address", async ({
  browser,
}) => {
  const { suffix, tokens } = await seed({
    users: ["ada", "bea"],
    channels: ["general"],
  });
  const address = `shared${suffix}@example.com`;
  const refusal = "This address is already in use by another account.";

  // Bea, signed in and not held: an ordinary change from the account page.
  const B = await (await browser.newContext()).newPage();
  await signIn(B, tokens.bea);
  await serverSendsLinks(new URL(B.url()).origin);
  await B.goto(
    await linkToTakenAddress(`bea${suffix}`, `ada${suffix}`, address),
  );
  const panel = B.locator(".front-door-form");
  const confirm = panel.getByRole("button", { name: "Confirm" });
  await expect(panel.getByRole("button", { name: "Log out" })).toBeVisible();
  await expect(panel.getByRole("link", { name: "Open Stoop" })).toBeVisible();

  await confirm.focus();
  await B.keyboard.press("Enter");
  await expect(panel.getByRole("alert")).toHaveText(refusal);
  await expect(confirm, "it could only fail again").toBeDisabled();
  await expect(
    panel.locator("h2"),
    "focus is not dropped with the dead button",
  ).toBeFocused();
  await expect(panel.getByRole("button", { name: "Log out" })).toBeVisible();
  await expect(panel.getByRole("link", { name: "Open Stoop" })).toHaveCount(0);

  // Not held, the address is changed on the account page, where nothing
  // is waiting any more.
  await panel.getByRole("link", { name: "Use a different address" }).click();
  await expect(B).toHaveURL(/\/profile\?tab=security/);
  const card = B.locator("section.email-section");
  await expect(card).toBeVisible();
  await expect(card).not.toContainText(address);

  // Held, the same link's page leads to the email step's address form.
  // Confirm is pressed before the page knows who is looking: its first
  // GetMe read the account with the address still waiting, and is held
  // back here until the refusal has landed, so only an answer asked for
  // after it can show the form.
  await requireEmail(true);
  let answered = () => {};
  const read = new Promise<void>((resolve) => {
    answered = resolve;
  });
  let release = () => {};
  const refused = new Promise<void>((resolve) => {
    release = resolve;
  });
  await B.route(
    "**/stoop.auth.v1.AuthService/GetMe",
    async (route) => {
      const response = await route.fetch();
      answered();
      await refused;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await B.goto(
    await linkToTakenAddress(`bea${suffix}`, `ada${suffix}`, address),
  );
  await read;
  await confirm.click();
  await expect(panel.getByRole("alert")).toHaveText(refusal);
  release();
  await expect(confirm).toBeDisabled();
  await expect(confirm).toHaveText("Confirm");
  await panel.getByRole("link", { name: "Use a different address" }).click();
  const step = B.locator(".email-gate");
  await expect(step.locator("h2")).toHaveText("Email address");
  await expect(B.getByLabel("Email address")).toBeVisible();

  // Signed out on this browser: the one way on is back to sign in.
  const S = await (await browser.newContext()).newPage();
  await S.goto(
    await linkToTakenAddress(`bea${suffix}`, `ada${suffix}`, address),
  );
  const out = S.locator(".front-door-form");
  await expect(
    out.getByRole("link", { name: "Back to sign in" }),
  ).toBeVisible();
  await expect(out.getByRole("link", { name: "Open Stoop" })).toBeVisible();
  await out.getByRole("button", { name: "Confirm" }).click();
  await expect(out.getByRole("alert")).toHaveText(refusal);
  await expect(out.getByRole("button", { name: "Confirm" })).toBeDisabled();
  await expect(
    out.getByRole("link", { name: "Back to sign in" }),
  ).toBeVisible();
  await expect(out.getByRole("link")).toHaveCount(1);
  await expect(out.getByRole("button", { name: "Log out" })).toHaveCount(0);
});
