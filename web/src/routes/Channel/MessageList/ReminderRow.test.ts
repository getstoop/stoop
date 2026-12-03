import { create } from "@bufbuild/protobuf";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Member } from "../../../gen/stoop/chat/v1/member_pb";
import {
  MessageAuthorSchema,
  MessageSchema,
  SystemEventSchema,
} from "../../../gen/stoop/chat/v1/message_pb";
import { ReminderRow } from "./ReminderRow";

vi.mock("../../../api/clients", () => ({ chatClient: {}, authClient: {} }));
vi.stubGlobal("location", { origin: "https://porch.example.test" });

const SAM = "11111111-1111-4111-8111-111111111111";
const ADA = "22222222-2222-4222-8222-222222222222";

const members = new Map<string, Member>([
  [SAM, { userId: SAM, username: "Sam", displayName: "Sam" } as Member],
  [ADA, { userId: ADA, username: "ada", displayName: "Ada" } as Member],
]);

const reminder = (content: string, flags: { here?: boolean } = {}) => {
  const made = create(MessageSchema, {
    id: "m1",
    author: create(MessageAuthorSchema, { id: ADA, username: "ada" }),
    content,
    mentionsHere: flags.here ?? false,
  });
  made.event = create(SystemEventSchema, {
    kind: { case: "reminder", value: {} },
  });
  return made;
};

const render = (content: string, flags: { here?: boolean } = {}) =>
  renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(ReminderRow, {
        message: reminder(content, flags),
        index: 0,
        top: 0,
        measure: () => {},
        members,
        groups: new Map(),
        channels: new Map(),
        myUserId: SAM,
        fresh: false,
        canDelete: false,
        onCard: () => {},
        onGroup: () => {},
        onDelete: () => {},
      }),
    ),
  );

// The text under the head line.
const text = (html: string) =>
  html.slice(html.indexOf('<div class="reminder-text">'));

describe("ReminderRow", () => {
  it("draws a token as a message's mention, the reader's own marked", () => {
    const html = text(render(`Call <@u:${SAM}:sam> about it`));
    expect(html).toContain(
      '<button type="button" class="mention person me">@sam</button>',
    );
    expect(html).not.toContain("&lt;@u:");
  });

  it("leaves everything else as typed, not as Markdown", () => {
    const html = text(render("**Order** the _pizza_ at https://a.example"));
    expect(html).toContain("**Order** the _pizza_ at https://a.example");
    expect(html).not.toContain("<strong>");
    expect(html).not.toContain("<a ");
  });

  it("marks @here only when the row's flag says so", () => {
    expect(text(render("ask @here", { here: true }))).toContain(
      '<span class="mention me">@here</span>',
    );
    expect(text(render("ask @here"))).not.toContain("mention");
  });

  it("reads a mention it can't find as its handle, in plain text", () => {
    const gone = "33333333-3333-4333-8333-333333333333";
    const html = text(render(`ask <@u:${gone}:cal>`));
    expect(html).toContain("ask @cal");
    expect(html).not.toContain("mention");
  });
});
