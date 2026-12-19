import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NO_MEMBERS } from "../../../core/mentions";
import { MessageAuthorSchema } from "../../../gen/stoop/chat/v1/message_pb";
import {
  type MessageReport,
  MessageReportFilingSchema,
  MessageReportSchema,
  MessageReportStatus,
  ReportReason,
} from "../../../gen/stoop/chat/v1/report_pb";
import { ReportCard } from "./ReportCard";

// An open case as a moderator sees it in Space settings → Reports: one
// in a public channel, one in a private channel the moderator is not in
// (no link, a line saying why), one the author edited since, one with
// only files, one the retention sweep emptied, and one whose reporter
// deleted their account. The actions do nothing here.

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, enabled: false } },
});

const hoursAgo = (hours: number) =>
  timestampFromDate(new Date(Date.now() - hours * 3_600_000));

const person = (id: string, displayName: string) =>
  create(MessageAuthorSchema, {
    id,
    username: displayName.toLowerCase(),
    displayName,
  });

const filing = (
  reporter: string,
  reason: ReportReason,
  note: string,
  hours: number,
) =>
  create(MessageReportFilingSchema, {
    reporter: person(reporter, reporter),
    reason,
    note,
    createdAt: hoursAgo(hours),
  });

const base = create(MessageReportSchema, {
  id: "r1",
  channelName: "general",
  messageId: "m1",
  author: person("dev", "Dev"),
  messageSentAt: hoursAgo(3),
  snapshotText:
    "Concert tickets for sale, cheap, limited time. Message me now before they are gone!!",
  status: MessageReportStatus.OPEN,
  filings: [
    filing("Marisol", ReportReason.SPAM, "Third time this week.", 2),
    filing("Tomas", ReportReason.SPAM, "", 1),
  ],
});

const report = (fields: Partial<MessageReport>): MessageReport => ({
  ...base,
  ...fields,
});

const meta: Meta<typeof ReportCard> = {
  title: "Space settings/ReportCard",
  component: ReportCard,
  decorators: [
    (Story) => (
      <QueryClientProvider client={queryClient}>
        <div style={{ maxWidth: 720 }}>
          <Story />
        </div>
      </QueryClientProvider>
    ),
  ],
  args: {
    report: report({}),
    members: NO_MEMBERS,
    channelPrivate: false,
    busy: false,
    error: null,
    onView: () => {},
    onDismiss: () => {},
    onRemove: () => {},
  },
};
export default meta;

type Story = StoryObj<typeof ReportCard>;

export const PublicChannel: Story = {};

export const PrivateChannelOutside: Story = {
  args: {
    channelPrivate: true,
    report: report({
      channelName: "book-club",
      messageId: "",
      author: person("priya", "Priya"),
      messageSentAt: hoursAgo(26),
      snapshotText:
        "Honestly nobody wants you at the next one, just stop coming.",
      filings: [
        filing("Tomas", ReportReason.HARASSMENT, "Aimed at a new member.", 20),
      ],
    }),
  },
};

export const Edited: Story = {
  args: {
    report: report({
      snapshotText: "Selling my old bike, **cash only**, no questions asked",
      currentText: "Selling my old bike",
    }),
  },
};

export const FilesOnly: Story = {
  args: {
    report: report({
      snapshotText: "",
      snapshotFiles: ["flyer.pdf", "photo.png"],
    }),
  },
};

export const NoLongerKept: Story = {
  args: {
    report: report({ messageId: "", snapshotText: "" }),
  },
};

export const ReporterDeleted: Story = {
  args: {
    report: report({
      filings: [
        create(MessageReportFilingSchema, {
          reporter: create(MessageAuthorSchema, {
            id: "gone",
            username: "wren",
            displayName: "wren",
            deleted: true,
          }),
          reason: ReportReason.SPAM,
          note: "",
          createdAt: hoursAgo(5),
        }),
      ],
    }),
  },
};

export const Failed: Story = {
  args: { error: "You can't moderate messages in this space." },
};
