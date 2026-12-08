import type { Page } from "@playwright/test";
import { BASE } from "../e2e/seed.mjs";
import {
  acceptDialog,
  COMPOSER,
  expect,
  gotoShared,
  live,
  rowByText,
  seed,
  sendMessage,
  signIn,
  spaceButton,
  spaceButtons,
  test,
} from "./lib";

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

// Reporting a message (STOOP-619): Report is on someone else's message in
// a space's channel, never on the reader's own and never in a direct
// message; the dialog takes a reason and a note, says who will see it,
// and a sent report is confirmed and lands in the space's queue. The
// form's "Also block" box is left unticked here.
test("report a message", async ({ browser }) => {
  // Ada owns the space and reads its queue; Bea wrote the message and Cal
  // reports it. A moderator who wrote it would not see its case.
  const { suffix, tokens, ids, space, channels } = await seed({
    users: ["ada", "bea", "cal"],
    channels: ["general"],
  });
  const beaName = `bea${suffix}`;
  const { message: tickets } = (await sendMessage(
    tokens.bea,
    channels.general,
    "Concert tickets for sale, cheap, message me now",
  )) as { message: { id: string } };
  await rpc(
    "SendMessage",
    {
      channelId: channels.general,
      threadRootId: tickets.id,
      content: "Still have four tickets left",
    },
    tokens.bea,
  );
  await sendMessage(
    tokens.cal,
    channels.general,
    "Is anyone else getting the street cleaning notice?",
  );

  const C = await (await browser.newContext()).newPage();
  await signIn(C, tokens.cal);
  await C.locator(COMPOSER).waitFor();
  const report = (text: string) =>
    rowByText(C, text).locator('.message-action[aria-label="Report"]');

  // Cal's own message has a toolbar, and no Report in it.
  const own = rowByText(C, "street cleaning");
  await own.hover();
  await expect(
    own.locator('.message-action[aria-label="Reply"]'),
    "the own message's toolbar is showing",
  ).toBeVisible();
  await expect(report("street cleaning"), "no Report on one's own").toHaveCount(
    0,
  );

  // Bea's has it.
  await rowByText(C, "Concert tickets").hover();
  await report("Concert tickets").click();
  const dialog = C.locator(".modal", { hasText: "Report message" });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.locator(".report-quote"),
    "the dialog quotes the message and its author",
  ).toContainText(beaName);
  await expect(dialog.locator(".report-quote")).toContainText(
    "Concert tickets for sale",
  );
  await expect(
    dialog.locator(".report-audience"),
    "it says who will see the report and that the author is not told",
  ).toHaveText(
    `The admins of ${space.name} will see this message and that you reported it. ${beaName} is not told.`,
  );
  const send = dialog.getByRole("button", { name: "Send report" });
  await expect(send, "Send report waits for a reason").toBeDisabled();
  await dialog.getByLabel("Spam").check();
  await expect(send).toBeEnabled();
  const note = dialog.getByLabel("Note (optional)");
  await note.fill("Third time this week in this channel");

  // Refusals, answered here rather than by the server: each is said above
  // the actions, keeps the reason and the note, and lets the report go
  // again; editing the note clears it.
  const failure = dialog.locator(".error");
  for (const [code, status, said] of [
    [
      "resource_exhausted",
      429,
      "You've sent too many reports in the last hour. Try again later.",
    ],
    [
      "not_found",
      404,
      "This message is no longer available, so it can't be reported.",
    ],
    ["internal", 500, "reporting broke"],
  ] as const) {
    await C.route("**/stoop.chat.v1.ChatService/ReportMessage", (route) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify({ code, message: "reporting broke" }),
      }),
    );
    await send.click();
    await expect(failure, `a ${code} refusal is said`).toHaveText(said);
    await expect(dialog.getByLabel("Spam")).toBeChecked();
    await expect(note).toHaveValue("Third time this week in this channel");
    await expect(send, "and the report can go again").toBeEnabled();
    await C.unroute("**/stoop.chat.v1.ChatService/ReportMessage");
    await note.press("End");
    await note.press("Space");
    await expect(failure, "editing the note clears it").toHaveCount(0);
    await note.press("Backspace");
  }
  await send.click();

  // Sent, the dialog says so and nothing is left to decide.
  const sent = sentStep(C);
  await expect(sent, "the report is confirmed in the dialog").toBeVisible();
  await expect(sent.locator(".modal-header h2")).toHaveText("Report sent");
  await expect(sent.locator(".report-sent")).toContainText(
    `The admins of ${space.name} will look at it. ${beaName} is not told.`,
  );
  await expect(sent.locator(".report-sent")).not.toContainText("blocked");
  await expect(dialog, "the form is not reachable again").toHaveCount(0);
  await expect(C.locator(".report-form")).toHaveCount(0);
  await expect(
    C.locator('.modal[data-dialog="notice"]'),
    "no notice beside the dialog",
  ).toHaveCount(0);
  await sent.getByRole("button", { name: "Done" }).click();
  await expect(sent, "Done closes it").toHaveCount(0);
  expect(await blockedIds(tokens.cal), "and blocks nobody").toEqual([]);

  // It is in the space's queue, as Cal sent it.
  const { reports } = await rpc<{
    reports?: {
      snapshotText: string;
      filings: { reason: string; note: string }[];
    }[];
  }>("ListMessageReports", { spaceId: space.id }, tokens.ada);
  expect(reports, "one open case").toHaveLength(1);
  expect(reports?.[0].snapshotText).toContain("Concert tickets for sale");
  expect(reports?.[0].filings).toEqual([
    expect.objectContaining({
      reason: "REPORT_REASON_SPAM",
      note: "Third time this week in this channel",
    }),
  ]);

  // In a thread the dialog sits inside the side panel's component tree:
  // Escape closes the dialog and leaves the panel open.
  await rowByText(C, "Concert tickets").locator(".thread-summary").click();
  const panel = C.locator(".side-panel");
  const reply = panel.locator(".message", {
    has: C.locator(".message-content", { hasText: "four tickets left" }),
  });
  await reply.hover();
  await reply.locator('.message-action[aria-label="Report"]').click();
  await expect(dialog, "Report opens from a thread reply").toBeVisible();
  await C.keyboard.press("Escape");
  await expect(dialog, "Escape closes the dialog").toHaveCount(0);
  // That the panel stays is something not happening, so it waits rather
  // than polls: a closing panel slides out for a moment before it goes.
  await C.waitForTimeout(600);
  await expect(panel, "and leaves the thread open").toHaveCount(1);
  await expect(panel).not.toHaveClass(/leaving/);

  // A direct message has no Report.
  const { directMessage } = await rpc<{
    directMessage: { channel: { id: string } };
  }>("OpenDirectMessage", { userIds: [ids.cal] }, tokens.bea);
  await sendMessage(
    tokens.bea,
    directMessage.channel.id,
    "Selling tickets to you directly",
  );
  await gotoShared(C, `/dm/${directMessage.channel.id}`);
  const inDM = rowByText(C, "Selling tickets");
  await inDM.hover();
  await expect(
    inDM.locator('.message-action[aria-label="Reply"]'),
    "the direct message's toolbar is showing",
  ).toBeVisible();
  await expect(
    report("Selling tickets"),
    "no Report in a direct message",
  ).toHaveCount(0);
});

// The "Also block" box in the form (off by default): ticked, the report
// goes first and then the author is blocked, their message turning into a
// placeholder; a block that fails is said in the confirmation and the
// report still counts.
test("block the author with the report", async ({ browser }) => {
  const { suffix, tokens, ids, space } = await queueCase();
  const beaName = `bea${suffix}`;
  const C = await (await browser.newContext()).newPage();
  await signIn(C, tokens.cal);
  await C.locator(COMPOSER).waitFor();
  const row = rowByText(C, "Concert tickets");
  await row.hover();
  await row.locator('.message-action[aria-label="Report"]').click();
  const dialog = C.locator(".modal", { hasText: "Report message" });
  await dialog.getByLabel("Spam").check();
  const box = dialog.getByLabel(`Also block ${beaName}`);
  await expect(box, "off by default").not.toBeChecked();
  await expect(
    dialog.getByRole("button", { name: "Send report", exact: true }),
    "a plain send while it is off",
  ).toBeEnabled();
  await expect(dialog.locator(".report-also-block")).not.toContainText(
    "You can undo this",
  );

  // A refused report: nothing is blocked and the form keeps the tick.
  await C.route("**/stoop.chat.v1.ChatService/ReportMessage", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ code: "internal", message: "reporting broke" }),
    }),
  );
  await box.check();
  await expect(
    dialog.locator(".report-also-block"),
    "ticked, the row says what a block does",
  ).toContainText("You can undo this from your profile.");
  await dialog.getByRole("button", { name: "Send report and block" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("reporting broke");
  await expect(box, "the tick is kept").toBeChecked();
  await expect(dialog.getByLabel("Spam")).toBeChecked();
  expect(await blockedIds(tokens.cal), "nobody is blocked").toEqual([]);
  await C.unroute("**/stoop.chat.v1.ChatService/ReportMessage");

  // A refused block: the report is in, the confirmation says so.
  await C.route("**/stoop.chat.v1.ChatService/BlockUser", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ code: "internal", message: "blocking broke" }),
    }),
  );
  await dialog.getByRole("button", { name: "Send report and block" }).click();
  const failed = sentStep(C);
  await expect(failed.locator(".report-sent")).toContainText(
    `Couldn't block ${beaName}.`,
  );
  await expect(failed.locator(".report-sent")).toContainText("blocking broke");
  expect(await blockedIds(tokens.cal), "nobody is blocked").toEqual([]);
  await failed.getByRole("button", { name: "Done" }).click();
  await expect(failed).toHaveCount(0);
  await C.unroute("**/stoop.chat.v1.ChatService/BlockUser");
  const { reports } = await rpc<{ reports?: { filings: object[] }[] }>(
    "ListMessageReports",
    { spaceId: space.id },
    tokens.ada,
  );
  expect(reports, "the report counts as sent").toHaveLength(1);

  // The same again, the block going through.
  await row.hover();
  await row.locator('.message-action[aria-label="Report"]').click();
  const again = C.locator(".modal", { hasText: "Report message" });
  await again.getByLabel("Spam").check();
  await again.getByLabel(`Also block ${beaName}`).check();
  await again.getByRole("button", { name: "Send report and block" }).click();
  const sent = sentStep(C);
  await expect(sent.locator(".report-sent")).toContainText(
    `${beaName} is blocked.`,
  );
  await sent.getByRole("button", { name: "Done" }).click();
  expect(await blockedIds(tokens.cal), "Bea is blocked").toEqual([ids.bea]);
  await expect(
    rowByText(C, "Concert tickets"),
    "the reported message is hidden",
  ).toHaveCount(0);
  const placeholder = C.locator(".message-list .blocked-message");
  await expect(placeholder, "a placeholder in its place").toHaveCount(1);
  await expect(
    placeholder,
    "which takes the focus the Report button had",
  ).toBeFocused();
  await expect(
    C.locator('.modal[data-dialog="notice"]'),
    "with no notice after it",
  ).toHaveCount(0);
  await gotoShared(C, "/profile?tab=security");
  await expect(
    C.locator(".blocked-section"),
    "the profile lists the blocked author",
  ).toContainText(beaName);
});

// Someone blocked already has no box in the form.
test("no Also block box for an author already blocked", async ({ browser }) => {
  const { tokens, ids } = await queueCase();
  await rpc("BlockUser", { userId: ids.bea }, tokens.cal);
  const C = await (await browser.newContext()).newPage();
  await signIn(C, tokens.cal);
  await C.locator(COMPOSER).waitFor();
  await C.locator(".message-list .blocked-message")
    .getByRole("button", { name: "Show", exact: true })
    .click();
  const row = rowByText(C, "Concert tickets");
  await row.hover();
  await row.locator('.message-action[aria-label="Report"]').click();
  const dialog = C.locator(".modal", { hasText: "Report message" });
  await expect(dialog.getByLabel("Spam")).toBeVisible();
  await expect(dialog.getByRole("checkbox"), "no box").toHaveCount(0);
  await dialog.getByLabel("Spam").check();
  await dialog.getByRole("button", { name: "Send report" }).click();
  await expect(sentStep(C).locator(".report-sent")).toBeVisible();
  await expect(sentStep(C).locator(".report-sent")).not.toContainText(
    "blocked",
  );
});

// The moderators' queue (STOOP-620): a case set up over RPC, read and
// closed by the space's owner in Space settings → Reports.
async function queueCase() {
  const seeded = await seed({
    users: ["ada", "bea", "cal"],
    channels: ["general"],
  });
  const { tokens, channels } = seeded;
  const { message } = (await sendMessage(
    tokens.bea,
    channels.general,
    "Concert tickets for sale, cheap, message me now",
  )) as { message: { id: string } };
  return { ...seeded, messageId: message.id };
}

const reportIt = (messageId: string, token: string) =>
  rpc(
    "ReportMessage",
    {
      messageId,
      reason: "REPORT_REASON_SPAM",
      note: "Third time this week",
    },
    token,
  );

// The report dialog once the report is sent.
const sentStep = (page: Page) => page.locator(".modal:has(.report-sent)");

// Who the token's account has blocked.
async function blockedIds(token: string) {
  const { users } = await rpc<{ users?: { id: string }[] }>(
    "ListBlockedUsers",
    {},
    token,
  );
  return (users ?? []).map((user) => user.id);
}

// Reports queueCase's message from its row, as spam.
const reportsTab = (page: Page) =>
  page.locator('.settings-tab[data-tab="reports"]');

test("remove a reported message from the queue", async ({ browser }) => {
  const { suffix, tokens, space, channels, messageId } = await queueCase();
  const A = await (await browser.newContext()).newPage();
  const C = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await gotoShared(A, `/s/${space.id}/c/${channels.general}`);
  await live(A);
  await signIn(C, tokens.cal);
  await gotoShared(C, `/s/${space.id}/c/${channels.general}`);
  await live(C);
  await expect(rowByText(C, "Concert tickets")).toHaveCount(1);
  await expect(
    spaceButton(A, "Reports"),
    "the header's Reports button, with no count before anything is reported",
  ).toHaveCount(1);
  await expect(A.locator(".sidebar-header .space-action-badge")).toHaveCount(0);

  // Reported while Ada is in the space: the count arrives over the socket.
  await reportIt(messageId, tokens.cal);
  const counted = spaceButton(A, "Reports, 1 to review");
  await expect(counted, "the Reports button carries the count").toHaveCount(1);
  await expect(counted.locator(".space-action-badge")).toHaveText("1");

  await counted.click();
  await expect(A, "and it opens Space settings → Reports").toHaveURL(
    /\/settings\?tab=reports/,
  );
  await expect(reportsTab(A).locator(".channel-badge")).toHaveText(/1$/);
  const card = A.locator(".report-card");
  await expect(card).toHaveCount(1);
  await expect(card.locator(".report-card-head")).toContainText(`bea${suffix}`);
  await expect(card.locator(".report-card-head")).toContainText("#general");
  await expect(card.locator(".report-copy")).toHaveText(
    "Concert tickets for sale, cheap, message me now",
  );
  await expect(card.locator(".report-filing")).toContainText(`cal${suffix}`);
  await expect(card.locator(".report-filing .badge")).toHaveText("Spam");
  await expect(card.locator(".report-filing")).toContainText(
    "Third time this week",
  );
  await expect(
    card.getByRole("button", { name: "View in channel" }),
    "the owner can read the channel, so there is a way in",
  ).toBeVisible();

  await card.getByRole("button", { name: "Remove message" }).click();
  await acceptDialog(A);
  await expect(card, "the case leaves the open list").toHaveCount(0);
  await expect(A.locator(".reports-section")).toContainText(
    "Nothing is waiting for review.",
  );
  await expect(
    reportsTab(A).locator(".channel-badge"),
    "and the count goes",
  ).toHaveCount(0);
  await expect(
    rowByText(C, "Concert tickets"),
    "the message is gone from the channel for the reporter",
  ).toHaveCount(0);

  await A.getByRole("button", { name: "Closed", exact: true }).click();
  const row = A.locator("tr[data-report]");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Concert tickets for sale");
  await expect(row.locator(".badge")).toHaveText("Removed");
  await expect(row).toContainText(`ada${suffix}`);

  await gotoShared(A, `/s/${space.id}/c/${channels.general}`);
  await expect(
    spaceButton(A, "Reports"),
    "and the header's Reports button loses its count",
  ).toHaveCount(1);
  await expect(A.locator(".sidebar-header .space-action-badge")).toHaveCount(0);
});

test("dismiss a report and keep the message", async ({ browser }) => {
  const { suffix, tokens, space, channels, messageId } = await queueCase();
  await reportIt(messageId, tokens.cal);
  const A = await (await browser.newContext()).newPage();
  await signIn(A, tokens.ada);
  await gotoShared(A, `/s/${space.id}/settings?tab=reports`);
  const card = A.locator(".report-card");
  await expect(card).toHaveCount(1);
  // The author edits it while the queue is open: the card shows both.
  await rpc(
    "EditMessage",
    { messageId, content: "Tickets all gone, thanks" },
    tokens.bea,
  );
  await expect(card.locator(".report-copy")).toHaveCount(2);
  await expect(card.locator(".report-copy").nth(1)).toContainText(
    "Tickets all gone, thanks",
  );
  // View in channel opens the channel at the message.
  await card.getByRole("button", { name: "View in channel" }).click();
  await expect(A).toHaveURL(new RegExp(`/c/${channels.general}`));
  await expect(rowByText(A, "Tickets all gone")).toHaveCount(1);
  await gotoShared(A, `/s/${space.id}/settings?tab=reports`);
  await card.getByRole("button", { name: "Dismiss" }).click();
  await expect(card).toHaveCount(0);
  await expect(reportsTab(A).locator(".channel-badge")).toHaveCount(0);

  await A.getByRole("button", { name: "Closed", exact: true }).click();
  const row = A.locator("tr[data-report]");
  await expect(row.locator(".badge")).toHaveText("Dismissed");
  // Opening the row shows who reported it and why.
  await row.getByRole("button", { name: /Who reported/ }).click();
  const detail = A.locator("tr.dt-detail .report-filing");
  await expect(detail).toContainText(`cal${suffix}`);
  await expect(detail).toContainText("Spam");
  await expect(detail).toContainText("Third time this week");

  const C = await (await browser.newContext()).newPage();
  await signIn(C, tokens.cal);
  await gotoShared(C, `/s/${space.id}/c/${channels.general}`);
  await expect(
    rowByText(C, "Tickets all gone"),
    "the message stays in the channel",
  ).toHaveCount(1);
});

test("a member has no Reports in Space settings", async ({ browser }) => {
  const { tokens, space, channels, messageId } = await queueCase();
  await reportIt(messageId, tokens.cal);
  const B = await (await browser.newContext()).newPage();
  await signIn(B, tokens.bea);
  await gotoShared(B, `/s/${space.id}/c/${channels.general}`);
  const buttons = await spaceButtons(B);
  expect(buttons, "no way into Space settings").not.toContain("Space settings");
  expect(
    buttons.some((name) => name.startsWith("Reports")),
    "and no Reports button",
  ).toBe(false);
  await gotoShared(B, `/s/${space.id}/settings?tab=integrations`);
  await expect(
    B.locator('.settings-tab[data-tab="integrations"]'),
  ).toBeVisible();
  await expect(reportsTab(B), "and no Reports entry").toHaveCount(0);
});
