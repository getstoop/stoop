import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  MessageReportSchema,
  MessageReportStatus,
  ReportReason,
} from "../../../gen/stoop/chat/v1/report_pb";
import { ClosedReports } from "./ClosedReports";

// The closed cases in Space settings → Reports: removed by a moderator,
// dismissed, removed by the author themselves, and one whose message the
// retention sweep took. A row's chevron opens who reported it and why.

const daysAgo = (days: number) =>
  timestampFromDate(new Date(Date.now() - days * 86_400_000));

const person = (displayName: string) => ({
  id: displayName.toLowerCase(),
  username: displayName.toLowerCase(),
  displayName,
});

const reports = [
  create(MessageReportSchema, {
    id: "r1",
    author: person("Dev"),
    snapshotText: "Free crypto giveaway, click the link in my profile",
    status: MessageReportStatus.REMOVED,
    closedBy: person("Ada"),
    closedAt: daysAgo(11),
    filings: [
      {
        reporter: person("Marisol"),
        reason: ReportReason.SPAM,
        note: "Posted in every channel.",
        createdAt: daysAgo(12),
      },
    ],
  }),
  create(MessageReportSchema, {
    id: "r2",
    author: person("Tomas"),
    snapshotText: "That bake sale flyer is ugly, sorry",
    status: MessageReportStatus.DISMISSED,
    closedBy: person("Ada"),
    closedAt: daysAgo(14),
    filings: [
      {
        reporter: person("Priya"),
        reason: ReportReason.OTHER,
        note: "",
        createdAt: daysAgo(15),
      },
    ],
  }),
  create(MessageReportSchema, {
    id: "r3",
    author: person("Priya"),
    snapshotText: "You people are all idiots",
    status: MessageReportStatus.REMOVED,
    closedBy: person("Priya"),
    closedAt: daysAgo(17),
  }),
  create(MessageReportSchema, {
    id: "r4",
    author: person("Omar"),
    status: MessageReportStatus.DISMISSED,
    closedBy: person("Ada"),
    closedAt: daysAgo(40),
  }),
];

const meta: Meta<typeof ClosedReports> = {
  title: "Space settings/ClosedReports",
  component: ClosedReports,
  args: { reports },
};
export default meta;

type Story = StoryObj<typeof ClosedReports>;

export const Closed: Story = {};

export const Loading: Story = { args: { reports: undefined } };

export const Empty: Story = { args: { reports: [] } };
