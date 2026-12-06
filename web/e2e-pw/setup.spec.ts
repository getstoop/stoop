import {
  currentStep,
  expect,
  menuItems,
  pastGate,
  pastTerms,
  reload,
  say,
  test,
} from "./lib";

declare global {
  interface Window {
    __copied?: string;
  }
}

// The space header's actions live behind its ⋮.

// First-run setup: the four-step wizard, the invite it mints, and the
// first person to arrive through that link.
// Ported from web/e2e/setup.mjs (STOOP-238). Deliberately unseeded — the
// signup flow is the subject, and a seeded user makes /setup unreachable.
test("the first-run wizard and the first invited member", async ({
  browser,
}) => {
  const suffix = String(Date.now() % 1000000);
  const password = "correct horse battery";
  const A = await (await browser.newContext()).newPage();

  await A.goto("/");
  await expect(A, "fresh instance: / lands on /setup").toHaveURL(/\/setup$/);
  const card = A.locator(".front-door-panel");
  const current = currentStep(A);
  await expect(card, "step 1 explains the admin account").toContainText(
    "runs the server",
  );
  await expect(
    A.getByRole("heading", { level: 1 }),
    "the welcome is beside the steps",
  ).toHaveText("Welcome to your new Stoop.");
  await expect(
    card.getByRole("heading", { level: 2 }),
    "the panel is headed with the step",
  ).toHaveText("Your account");
  await expect(
    A.locator(".setup-steps li").first(),
    "step 1 is the account step, announced as the current one",
  ).toHaveAttribute("aria-current", "step");
  await expect(current, "and only it").toHaveText(/Your account/);

  // At phone width the list gives way to a line over the step.
  await A.setViewportSize({ width: 390, height: 844 });
  await expect(A.locator(".setup-steps"), "no list on a phone").toBeHidden();
  await expect(
    card.locator(".setup-where"),
    "the step count instead",
  ).toHaveText(/^Step 1 of [78]$/);
  await A.setViewportSize({ width: 1280, height: 720 });
  await expect(
    card.locator(".setup-where"),
    "and not on a wide screen",
  ).toBeHidden();

  await A.locator('input[autocomplete="username"]').fill(`ada${suffix}`);
  await A.getByLabel("Password", { exact: true }).fill("short");
  await A.getByLabel("Confirm password").fill("short");
  await A.locator('button[type="submit"]').click();
  await expect(
    card.locator(".field-error"),
    "a short password is refused beside the field",
  ).toHaveText("At least 8 characters.");
  await expect(current, "and the wizard stays on step 1").toHaveText(
    /Your account/,
  );

  await A.getByLabel("Password", { exact: true }).fill(password);
  await A.locator('button[type="submit"]').click();
  await expect(
    card.locator(".field-error"),
    "a second password that differs is refused beside its field",
  ).toHaveText("The passwords don't match.");
  await expect(current, "and the wizard still stays on step 1").toHaveText(
    /Your account/,
  );

  await A.getByLabel("Confirm password").fill(password);
  await A.locator('button[type="submit"]').click();
  await expect(current, "advances to step 2").toHaveText(/Your space/);

  await A.getByLabel("Space name").fill("Stoop HQ");
  await A.locator('button[type="submit"]').click();
  await expect(current, "advances to remote access").toHaveText(
    /Remote access/,
  );

  // A reload part-way through picks up where it left off.
  await A.reload();
  await pastGate(A);
  await expect(A, "reload stays on /setup").toHaveURL(/\/setup$/);
  await expect(card, "the wizard welcomes the admin back").toContainText(
    "Welcome back",
  );
  await A.setViewportSize({ width: 390, height: 844 });
  await expect(
    card.locator(".setup-where"),
    "on a phone the resume page says where setup picks up",
  ).toHaveText(/^Step 3 of [78]Optional$/);
  await A.setViewportSize({ width: 1280, height: 720 });
  await A.getByRole("button", { name: "Continue setup" }).click();
  await expect(current, "resumes at remote access").toHaveText(/Remote access/);
  for (const option of [
    "Only my home network",
    "My own reverse proxy",
    "Cloudflare Tunnel",
    "Tailscale",
  ]) {
    await expect(
      A.getByRole("radio", { name: new RegExp(option) }),
      `remote access offers ${option}`,
    ).toBeVisible();
  }

  // Every reachability step can be left for Server admin.
  await A.getByRole("button", { name: "Set up later" }).click();
  await expect(current, "advances to the address").toHaveText(/Address/);
  await A.getByRole("button", { name: "Continue" }).click();
  await expect(
    current,
    "after the address: voice when the server has it, else email",
  ).toHaveText(/Voice and video|Email/);
  if ((await current.innerText()).includes("Voice")) {
    await A.getByRole("button", { name: "Set up later" }).click();
  }
  await expect(current, "email comes before the invite").toHaveText(/Email/);
  await A.getByRole("button", { name: "Continue" }).click();
  await expect(
    card.locator(".field-error"),
    "Continue with no host is refused beside the field",
  ).toHaveText("Enter a host, or set this up later.");
  await A.getByRole("button", { name: "Set up later" }).click();

  // The contact cannot be left for later: nobody new could join.
  await expect(current, "the contact comes before the invite").toHaveText(
    /Contact/,
  );
  await expect(
    card.getByRole("heading", { level: 2 }),
    "the step asks how members reach the admin",
  ).toHaveText("How can members reach you?");
  await expect(
    A.getByRole("button", { name: "Set up later" }),
    "the contact step has no Set up later",
  ).toHaveCount(0);
  const contact = A.getByLabel("Contact", { exact: true });
  await expect(contact, "nothing set yet").toHaveValue("");
  await A.getByRole("button", { name: "Continue" }).click();
  await expect(
    card.locator(".field-error"),
    "Continue with no contact is refused beside the field",
  ).toHaveText("Enter a link that starts with https://, or one email address.");
  await contact.fill("forms.example/stoop-hq");
  await A.getByRole("button", { name: "Continue" }).click();
  await expect(
    card.locator(".field-error"),
    "the server refuses what is neither a link nor an address",
  ).toHaveText("Enter a link that starts with https://, or one email address.");
  await expect(current, "and the wizard stays on the contact").toHaveText(
    /Contact/,
  );
  await contact.fill("https://forms.example/stoop-hq");
  await A.getByRole("button", { name: "Continue" }).click();
  await expect(current, "advances to the invite").toHaveText(/Invite people/);
  const summary = card.locator(".setup-summary");
  await expect(summary, "the summary names the account").toContainText(
    `Account ada${suffix}`,
  );
  await expect(summary, "and the skipped remote access").toContainText(
    "Remote access skipped",
  );
  await expect(summary, "and the skipped email").toContainText("Email skipped");

  // The step list beside it says the same.
  const row = (title: string) =>
    A.locator(".setup-steps li", { hasText: title });
  await expect(
    row("Your account"),
    "the list marks the account done",
  ).toHaveAttribute("data-mark", "done");
  await expect(
    row("Remote access"),
    "and remote access skipped",
  ).toHaveAttribute("data-mark", "skipped");
  await expect(row("Remote access"), "in words too").toContainText("Skipped");
  await expect(
    row("Invite people"),
    "the invite is the current step",
  ).toHaveAttribute("aria-current", "step");

  // On localhost the link only opens here; setting an address and coming
  // back shows the same invite, not a second one.
  const first = await A.locator(".link-box code").innerText();
  await expect(
    card.locator(".callout.warn"),
    "a localhost link is called out",
  ).toContainText("only opens on this machine");
  await A.getByRole("button", { name: "Set an address" }).click();
  await expect(current, "Set an address goes to the address").toHaveText(
    /Address/,
  );
  await A.getByRole("button", { name: "Continue" }).click();
  if ((await current.innerText()).includes("Voice")) {
    await A.getByRole("button", { name: "Set up later" }).click();
  }
  await expect(current, "then email").toHaveText(/Email/);
  // This time email is set up: Continue saves it on, nothing is sent.
  await A.getByLabel("Host", { exact: true }).fill("smtp.example.net");
  await A.getByLabel("From address", { exact: true }).fill("stoop@example.net");
  await A.getByRole("button", { name: "Continue" }).click();
  await expect(current, "then the contact again").toHaveText(/Contact/);
  await expect(
    A.getByLabel("Contact", { exact: true }),
    "filled with what the server has",
  ).toHaveValue("https://forms.example/stoop-hq");
  await A.getByRole("button", { name: "Continue" }).click();
  await expect(current, "back at the invite").toHaveText(/Invite people/);
  await expect(summary, "the summary names the email host").toContainText(
    "Email via smtp.example.net",
  );

  const link = await A.locator(".link-box code").innerText();
  expect(link, "the invite is minted once").toBe(first);
  const minted = new URL(link);
  expect(minted.origin, "the invite link points at this server").toBe(
    new URL(A.url()).origin,
  );
  expect(minted.pathname, "the invite link carries a join code").toMatch(
    /^\/join\/[1-9A-HJ-NP-Za-km-z]{10}$/,
  );
  expect(
    minted.searchParams.get("space"),
    "the invite link names the space",
  ).toBe("Stoop HQ");

  await A.evaluate(() => {
    navigator.clipboard.writeText = (t: string) => {
      window.__copied = t;
      return Promise.resolve();
    };
  });
  await A.locator(".link-box button").click();
  await expect
    .poll(() => A.evaluate(() => window.__copied), {
      message: "Copy button copies the link",
    })
    .toBe(link);

  await A.getByRole("button", { name: "Go to Stoop HQ" }).click();
  await pastTerms(A);
  await expect(A, "Go to the space lands in #general").toHaveURL(
    /\/s\/[^/]+\/c\/[^/]+$/,
  );
  await expect(A.locator(".space-name"), "space rendered").toHaveText(
    "Stoop HQ",
  );

  // The space opens with the invite again and what was left for later,
  // until the admin dismisses it.
  const firstRun = A.locator(".first-run");
  await expect(
    firstRun.locator(".link-box code"),
    "the first-run card repeats the invite link",
  ).toHaveText(link);
  await expect(firstRun, "and lists what was skipped").toContainText(
    "Remote access skipped",
  );
  await firstRun.getByRole("button", { name: "Dismiss" }).click();
  await expect(firstRun, "dismissed").toHaveCount(0);
  await reload(A);
  await expect(A.locator(".first-run"), "and it stays dismissed").toHaveCount(
    0,
  );

  // Admin is offered Invite people, which opens the invites page with
  // the invite from setup listed, unused.
  await A.locator(".sidebar-header .dots-menu-button").click();
  await A.getByRole("menuitem", { name: "Invite people" }).click();
  const setupInvite = A.locator(".card", { hasText: "Invites" }).locator(
    ".dt-row",
  );
  await expect(setupInvite, "setup invite listed").toHaveCount(1);
  await expect(setupInvite.locator("td").nth(3), "unused").toHaveText("0");
  await A.getByRole("link", { name: "Back to space" }).click();

  // Once set up: /setup bounces to /login, and so does / for a visitor.
  const B = await (await browser.newContext()).newPage();
  await B.goto("/setup");
  await expect(B, "/setup after setup → /login").toHaveURL(/\/login/);
  await B.goto("/");
  await expect(B, "second visitor: / → /login").toHaveURL(/\/login/);

  // B follows the onboarding link, creates an account, lands in the
  // space; A's message arrives live.
  await B.goto(link);
  await pastGate(B);
  await expect(
    B.locator(".invite-hero"),
    "invite link names the space",
  ).toContainText("Stoop HQ");
  await B.locator('input[autocomplete="username"]').fill(`friend${suffix}`);
  await B.getByLabel("Password", { exact: true }).fill(password);
  await B.getByLabel("Confirm password").fill(password);
  await B.locator('button[type="submit"]').click();
  await pastTerms(B);
  await expect(B.locator(".space-name"), "B lands in the space").toHaveText(
    "Stoop HQ",
  );
  await expect
    .poll(() => menuItems(B), { message: "a member is not offered Invite" })
    .not.toContain("Invite people");
  await expect(
    B.locator(".channel-add"),
    "member does not see Add channel",
  ).toHaveCount(0);
  await expect(
    A.locator(".channel-add").first(),
    "owner sees Add channel",
  ).toBeVisible();

  await say(A, `welcome ${suffix}`);
  await expect(
    B.locator(".message-list"),
    "B receives A's message live",
  ).toContainText(`welcome ${suffix}`);
});
