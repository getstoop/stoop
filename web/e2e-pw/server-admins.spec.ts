import type { Page } from "@playwright/test";
import { COMPOSER, expect, reload, say, seed, signIn, test } from "./lib";

// The server's admins (STOOP-631): a member finds them under About this
// server, the owner first, and reaches one by direct message, a shared
// space or not. Who is listed and whom the server lets open the
// conversation is internal/app's end-to-end tests.

test("a member finds the server's admins and messages one", async ({
  browser,
}) => {
  // ada, the first account, owns the server. cy is made an admin and
  // shares no space with bea.
  const { tokens, ids, suffix } = await seed({
    users: ["ada", "bea", "cy"],
    members: ["ada", "bea"],
  });
  const owner = await (await browser.newContext()).newPage();
  await signIn(owner, tokens.ada, "/profile?tab=about");
  const promoted = await owner.request.post(
    "/stoop.instance.v1.InstanceService/SetUserRole",
    {
      headers: { authorization: `Bearer ${tokens.ada}` },
      data: { userId: ids.cy, role: "INSTANCE_ROLE_ADMIN" },
    },
  );
  expect(promoted.ok(), "the owner makes cy an admin").toBe(true);

  const rows = (page: Page) => page.locator(".server-admins tbody tr");
  const messageButton = (page: Page, name: string) =>
    rows(page)
      .filter({ hasText: name })
      .getByRole("button", { name: /^Message/ });

  const member = await (await browser.newContext()).newPage();
  await signIn(member, tokens.bea, "/profile");
  await member.locator('.settings-tab[data-tab="about"]').click();
  await expect(member, "About this server is a URL").toHaveURL(/\?tab=about$/);
  await expect(member.locator(".settings-title")).toHaveText(
    "About this server",
  );
  await expect(
    member.locator(".about-server h3"),
    "the server is named",
  ).not.toBeEmpty();
  await expect(
    member.locator(".server-admins h3"),
    "the list has its heading",
  ).toHaveText("Server admins");
  await expect(
    member.locator(".about-app a"),
    "the publisher's contact page is linked",
  ).toHaveAttribute("href", "https://getstoop.org/contact");
  await expect(rows(member), "both admins, and nobody else").toHaveCount(2);
  await expect(rows(member).nth(0), "the owner comes first").toContainText(
    `ada${suffix}`,
  );
  await expect(
    rows(member).nth(0).locator(".badge"),
    "and is marked as the owner",
  ).toHaveText("owner");
  await expect(rows(member).nth(1), "then the other admin").toContainText(
    `cy${suffix}`,
  );
  await expect(
    rows(member).nth(1).locator(".badge"),
    "who is not marked",
  ).toHaveCount(0);

  // --- Message: an admin the member shares no space with
  await messageButton(member, `cy${suffix}`).click();
  await expect(member, "Message opens the conversation").toHaveURL(/\/dm\//);
  const withCy = new URL(member.url()).pathname;
  await expect(
    member.locator(".dm-title"),
    "the conversation is with that admin",
  ).toContainText(`cy${suffix}`);
  await member.locator(COMPOSER).waitFor();
  await say(member, "a question about my account");
  await expect(
    member.locator(".message", { hasText: "a question about my account" }),
    "and the message is sent",
  ).toBeVisible();

  // --- Message: the owner, a different conversation
  await member.goto("/profile?tab=about");
  await messageButton(member, `ada${suffix}`).click();
  await expect(member).toHaveURL(/\/dm\//);
  expect(
    new URL(member.url()).pathname,
    "each admin has a conversation of their own",
  ).not.toBe(withCy);
  await expect(member.locator(".dm-title")).toContainText(`ada${suffix}`);

  // --- an admin sees the same list, with no Message on their own row
  const admin = await (await browser.newContext()).newPage();
  await signIn(admin, tokens.cy, "/profile?tab=about");
  await expect(rows(admin)).toHaveCount(2);
  await expect(
    messageButton(admin, `ada${suffix}`),
    "an admin can message the other",
  ).toHaveCount(1);
  await expect(
    messageButton(admin, `cy${suffix}`),
    "nobody messages themselves from here",
  ).toHaveCount(0);
  // The owner's page read the list before cy was promoted.
  await reload(owner);
  await expect(rows(owner), "the owner's list has cy too").toHaveCount(2);
  await expect(
    messageButton(owner, `ada${suffix}`),
    "and no Message on the owner's own row",
  ).toHaveCount(0);

  // --- a blocked admin is still listed; the conversation is refused
  const blocked = await member.request.post(
    "/stoop.chat.v1.ChatService/BlockUser",
    {
      headers: { authorization: `Bearer ${tokens.bea}` },
      data: { userId: ids.cy },
    },
  );
  expect(blocked.ok(), "the member blocks cy").toBe(true);
  await member.goto("/profile?tab=about");
  await expect(rows(member), "a blocked admin stays listed").toHaveCount(2);
  await messageButton(member, `cy${suffix}`).click();
  await expect(
    member.getByText("Couldn't start a conversation"),
    "the refusal is said the way a person's card says it",
  ).toBeVisible();
  await expect(member, "and the page stays put").toHaveURL(/\?tab=about$/);
});
