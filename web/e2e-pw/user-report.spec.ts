import { BASE } from "../e2e/seed.mjs";
import { expect, seed, signIn, test } from "./lib";

// A ChatService call as the token's account; a refusal fails the spec.
async function rpc<Out>(proc: string, body: object, token: string) {
  const answer = await fetch(`${BASE}/stoop.chat.v1.ChatService/${proc}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  expect(answer.ok, `${proc} answered`).toBe(true);
  return (await answer.json()) as Out;
}

// Reporting a person (STOOP-638): Report sits in the ⋮ menu of their
// profile, above Block and never on one's own; the dialog takes a reason
// and a note and says who will see it; the form's "Also block" box
// (off by default) blocks them after the report is in.
test("report a person from their profile", async ({ browser }) => {
  const { suffix, tokens, ids, space } = await seed({
    users: ["ada", "bea", "cal"],
    channels: ["general"],
  });
  const beaName = `bea${suffix}`;

  const C = await (await browser.newContext()).newPage();
  await signIn(C, tokens.cal, `/s/${space.id}/u/${ids.cal}`);
  const items = C.getByRole("menuitem");
  const openMenu = async () => {
    await C.getByRole("button", { name: /^More actions for/ }).click();
    await items.first().waitFor();
    return (await items.allTextContents()).map((t) => t.trim());
  };

  // Cal's own profile has no Report.
  expect(await openMenu(), "no Report on one's own profile").not.toContain(
    "Report",
  );
  await C.keyboard.press("Escape");

  // Bea's has it, right above Block.
  await C.goto(`/s/${space.id}/u/${ids.bea}`);
  const labels = await openMenu();
  expect(labels.indexOf("Report"), "Report is offered").toBeGreaterThan(-1);
  expect(labels.indexOf("Block"), "directly above Block").toBe(
    labels.indexOf("Report") + 1,
  );
  await C.getByRole("menuitem", { name: "Report", exact: true }).click();

  const dialog = C.locator(".modal", { hasText: `Report ${beaName}` });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".report-person")).toContainText(`@${beaName}`);
  await expect(dialog.locator(".report-audience")).toHaveText(
    new RegExp(
      `^The admins of .+ will see that you reported ${beaName}, and why. ${beaName} is not told.$`,
    ),
  );
  const send = dialog.getByRole("button", { name: "Send report" });
  await expect(send, "Send report waits for a reason").toBeDisabled();
  await dialog.getByLabel("Spam").check();
  await dialog.getByLabel("Note (optional)").fill("Keeps posting ads");
  const box = dialog.getByLabel(`Also block ${beaName}`);
  await expect(box, "off by default").not.toBeChecked();
  await send.click();

  // Sent without the box: nothing to decide, nobody blocked.
  const sent = C.locator(".modal:has(.report-sent)");
  await expect(sent.locator(".modal-header h2")).toHaveText("Report sent");
  await expect(sent.locator(".report-sent")).toContainText(
    `will look at it. ${beaName} is not told.`,
  );
  await expect(sent.locator(".report-sent")).not.toContainText("blocked");
  await sent.getByRole("button", { name: "Done" }).click();
  await expect(sent).toHaveCount(0);
  const blocked = async () =>
    (
      (
        await rpc<{ users?: { id: string }[] }>(
          "ListBlockedUsers",
          {},
          tokens.cal,
        )
      ).users ?? []
    ).map((user) => user.id);
  expect(await blocked(), "nobody is blocked").toEqual([]);

  // Ticked, the block refused: the report is in, the confirmation says so.
  await C.route("**/stoop.chat.v1.ChatService/BlockUser", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ code: "internal", message: "blocking broke" }),
    }),
  );
  await C.goto(`/s/${space.id}/u/${ids.bea}`);
  await openMenu();
  await C.getByRole("menuitem", { name: "Report", exact: true }).click();
  const refused = C.locator(".modal", { hasText: `Report ${beaName}` });
  await refused.getByLabel("Spam").check();
  await refused.getByLabel(`Also block ${beaName}`).check();
  await refused.getByRole("button", { name: "Send report and block" }).click();
  const failed = C.locator(".modal:has(.report-sent)");
  await expect(failed.locator(".report-sent")).toContainText(
    `Couldn't block ${beaName}.`,
  );
  await expect(failed.locator(".report-sent")).toContainText("blocking broke");
  await failed.getByRole("button", { name: "Done" }).click();
  await expect(failed).toHaveCount(0);
  expect(await blocked(), "nobody is blocked").toEqual([]);
  await C.unroute("**/stoop.chat.v1.ChatService/BlockUser");

  // Ticked: the report goes, then the block.
  await C.goto(`/s/${space.id}/u/${ids.bea}`);
  await openMenu();
  await C.getByRole("menuitem", { name: "Report", exact: true }).click();
  const again = C.locator(".modal", { hasText: `Report ${beaName}` });
  await again.getByLabel("Spam").check();
  await again.getByLabel(`Also block ${beaName}`).check();
  await again.getByRole("button", { name: "Send report and block" }).click();
  const done = C.locator(".modal:has(.report-sent)");
  await expect(done.locator(".report-sent")).toContainText(
    `${beaName} is blocked.`,
  );
  await done.getByRole("button", { name: "Done" }).click();
  expect(await blocked(), "Bea is blocked").toEqual([ids.bea]);

  // Blocked already: no box.
  await C.goto(`/s/${space.id}/u/${ids.bea}`);
  await openMenu();
  await C.getByRole("menuitem", { name: "Report", exact: true }).click();
  const third = C.locator(".modal", { hasText: `Report ${beaName}` });
  await expect(third.getByLabel("Spam")).toBeVisible();
  await expect(third.getByRole("checkbox"), "no box").toHaveCount(0);
});
