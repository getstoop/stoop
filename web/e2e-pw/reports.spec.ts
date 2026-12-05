import { BASE } from "../e2e/seed.mjs";
import {
  COMPOSER,
  expect,
  gotoShared,
  rowByText,
  seed,
  sendMessage,
  signIn,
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
// and a sent report is confirmed and lands in the space's queue.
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

  const confirmed = C.locator('.modal[data-dialog="notice"]');
  await expect(confirmed, "the report is confirmed").toContainText(
    "Report sent",
  );
  await expect(dialog, "and the dialog has closed").toHaveCount(0);
  await confirmed.getByRole("button", { name: "OK" }).click();
  await expect(confirmed).toHaveCount(0);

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
