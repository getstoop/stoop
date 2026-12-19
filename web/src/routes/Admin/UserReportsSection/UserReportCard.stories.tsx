import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { MessageAuthorSchema } from "../../../gen/stoop/chat/v1/message_pb";
import {
  ReportReason,
  type UserReport,
  UserReportFilingSchema,
  UserReportSchema,
  UserReportStatus,
  UserReportSubjectSchema,
} from "../../../gen/stoop/chat/v1/report_pb";
import { UserReportCard } from "./UserReportCard";

// An open case as a server admin sees it in Server admin → Reports: a
// member reported twice with history, an admin, the owner (no Deactivate,
// a line saying why), an account already deactivated, one its owner
// deleted, and one whose reporter deleted their account. The actions do
// nothing here.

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
  create(UserReportFilingSchema, {
    reporter: person(reporter, reporter),
    reason,
    note,
    createdAt: hoursAgo(hours),
  });

const subject = (fields: MessageInitShape<typeof UserReportSubjectSchema>) =>
  create(UserReportSubjectSchema, {
    id: "dev",
    username: "dev",
    displayName: "Dev Okafor",
    createdAt: hoursAgo(24 * 400),
    ...fields,
  });

const base = create(UserReportSchema, {
  id: "r1",
  subject: subject({}),
  status: UserReportStatus.OPEN,
  createdAt: hoursAgo(2),
  filings: [
    filing(
      "Marisol",
      ReportReason.HARASSMENT,
      "Keeps messaging me after I asked them to stop.",
      2,
    ),
    filing("Tomas", ReportReason.HARASSMENT, "", 1),
  ],
  earlierDeactivatedCount: 1,
  earlierDismissedCount: 1,
  reportedMessagesRemovedCount: 1,
  reportedMessagesDismissedCount: 1,
  reportedMessagesOpenCount: 1,
});

const report = (fields: Partial<UserReport>): UserReport => ({
  ...base,
  ...fields,
});

// The card links to the person's profile, so it needs a router.
const withRouter: Decorator = (Story) => {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <div style={{ maxWidth: 720 }}>
          <Story />
        </div>
      ),
    }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return <RouterProvider router={router} />;
};

const meta: Meta<typeof UserReportCard> = {
  title: "Server admin/UserReportCard",
  component: UserReportCard,
  decorators: [withRouter],
  args: {
    report: report({}),
    busy: false,
    error: null,
    onDismiss: () => {},
    onDeactivate: () => {},
  },
};
export default meta;

type Story = StoryObj<typeof UserReportCard>;

export const WithHistory: Story = {};

export const FirstReport: Story = {
  args: {
    report: report({
      filings: [filing("Priya", ReportReason.SPAM, "", 5)],
      earlierDeactivatedCount: 0,
      earlierDismissedCount: 0,
      reportedMessagesRemovedCount: 0,
      reportedMessagesDismissedCount: 0,
      reportedMessagesOpenCount: 0,
    }),
  },
};

export const Admin: Story = {
  args: {
    report: report({ subject: subject({ admin: true }) }),
  },
};

export const Owner: Story = {
  args: {
    report: report({
      subject: subject({ id: "rosa", username: "rosa", owner: true }),
    }),
  },
};

export const AlreadyDeactivated: Story = {
  args: {
    report: report({ subject: subject({ deactivated: true }) }),
  },
};

// The person deleted their own account; the case stays for an admin to
// close.
export const AccountDeleted: Story = {
  args: {
    report: report({
      subject: subject({ deactivated: true, deleted: true }),
    }),
  },
};

export const ReporterDeleted: Story = {
  args: {
    report: report({
      filings: [
        create(UserReportFilingSchema, {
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
  args: { error: "You can't deactivate the last active admin." },
};
