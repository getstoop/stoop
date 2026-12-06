import { BASE } from "../e2e/seed.mjs";
import { expect, seed, sendMessage, signIn, test } from "./lib";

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

// A report reaches the space's moderator in Activity (STOOP-621): a row
// with a flag, "reported a message", the space and Reports; selecting it
// reads it and opens the space's settings at Reports; and it leaves the
// feed when the case closes.
test("a report shows in a moderator's activity", async ({ browser }) => {
  // Ada owns the space; Bea wrote the message and Cal reports it.
  const { suffix, tokens, space, channels } = await seed({
    users: ["ada", "bea", "cal"],
    channels: ["general"],
  });
  const { message } = (await sendMessage(
    tokens.bea,
    channels.general,
    "Concert tickets for sale, cheap, message me now",
  )) as { message: { id: string } };

  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada, "/activity");
  const rows = A.locator(".activity-row", { hasText: "reported a message" });
  await expect(rows, "nothing reported yet").toHaveCount(0);

  await rpc(
    "ReportMessage",
    { messageId: message.id, reason: "REPORT_REASON_SPAM" },
    tokens.cal,
  );

  const row = A.locator(".activity-section.new .activity-row", {
    hasText: "reported a message",
  });
  await expect(row, "the report arrives in New, live").toHaveCount(1);
  await expect(row.locator(".activity-title strong")).toHaveText(
    `cal${suffix}`,
  );
  await expect(
    row.locator(".activity-place"),
    "it names the space and Reports, and no channel",
  ).toHaveText(` · ${space.name} · Reports`);
  await expect(row.locator(".activity-kind")).toHaveAttribute(
    "title",
    "Report",
  );
  await expect(row.locator(".activity-kind svg")).toHaveCount(1);
  await expect(row.locator(".activity-preview")).toHaveText(
    "Concert tickets for sale, cheap, message me now",
  );
  await expect(
    A.locator(".space-pill.activity .pill-dot"),
    "the activity pill is dotted",
  ).toHaveCount(1);

  // Selecting it reads it and opens the space's settings at Reports.
  await row.click();
  await expect(A).toHaveURL(
    new RegExp(`/s/${space.id}/settings\\?tab=reports$`),
  );
  await expect(
    A.locator(".reports-section"),
    "the Reports section is showing",
  ).toContainText("Concert tickets for sale");
  await expect(A.locator('.settings-tab[data-tab="reports"]')).toHaveClass(
    /active/,
  );
  await A.goBack();
  await expect(A).toHaveURL(/\/activity$/);
  await expect(
    A.locator(".activity-section.read .activity-row", {
      hasText: "reported a message",
    }),
    "the opened row is read",
  ).toHaveCount(1);

  // Closing the case takes the row out of the feed, with no reload.
  const { reports } = await rpc<{ reports: { id: string }[] }>(
    "ListMessageReports",
    { spaceId: space.id },
    tokens.ada,
  );
  await rpc(
    "ResolveMessageReport",
    { reportId: reports[0].id, outcome: "MESSAGE_REPORT_OUTCOME_DISMISS" },
    tokens.ada,
  );
  await expect(rows, "the row leaves when the case closes").toHaveCount(0);
});
