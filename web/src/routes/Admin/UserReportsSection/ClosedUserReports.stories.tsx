import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  ReportReason,
  UserReportSchema,
  UserReportStatus,
} from "../../../gen/stoop/chat/v1/report_pb";
import { ClosedUserReports } from "./ClosedUserReports";

// The closed cases in Server admin → Reports: one deactivated whose
// account is still off (a row's chevron opens the reactivation), one
// deactivated and reactivated since, one deactivated whose owner deleted
// the account afterwards, and one dismissed.

const daysAgo = (days: number) =>
  timestampFromDate(new Date(Date.now() - days * 86_400_000));

const person = (displayName: string) => ({
  id: displayName.toLowerCase(),
  username: displayName.toLowerCase(),
  displayName,
});

const filings = (reporter: string) => [
  {
    reporter: person(reporter),
    reason: ReportReason.HARASSMENT,
    note: "Kept messaging me after I asked them to stop.",
    createdAt: daysAgo(12),
  },
];

const reports = [
  create(UserReportSchema, {
    id: "r1",
    subject: { ...person("Dev"), deactivated: true },
    status: UserReportStatus.DEACTIVATED,
    closedBy: person("Ada"),
    closedAt: daysAgo(11),
    filings: filings("Marisol"),
  }),
  create(UserReportSchema, {
    id: "r2",
    subject: person("Tomas"),
    status: UserReportStatus.DEACTIVATED,
    closedBy: person("Ada"),
    closedAt: daysAgo(14),
    filings: filings("Priya"),
  }),
  create(UserReportSchema, {
    id: "r4",
    subject: { ...person("Lena"), deactivated: true, deleted: true },
    status: UserReportStatus.DEACTIVATED,
    closedBy: person("Ada"),
    closedAt: daysAgo(20),
    filings: filings("Tomas"),
  }),
  create(UserReportSchema, {
    id: "r3",
    subject: person("Omar"),
    status: UserReportStatus.DISMISSED,
    closedBy: person("Ada"),
    closedAt: daysAgo(40),
  }),
];

const meta: Meta<typeof ClosedUserReports> = {
  title: "Server admin/ClosedUserReports",
  component: ClosedUserReports,
  args: {
    reports,
    busy: new Set<string>(),
    errors: {},
    onReactivate: () => {},
  },
};
export default meta;

export const Closed: StoryObj<typeof ClosedUserReports> = {};

export const Empty: StoryObj<typeof ClosedUserReports> = {
  args: { reports: [] },
};
