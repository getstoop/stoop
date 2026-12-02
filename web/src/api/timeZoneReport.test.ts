import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useConnectionStore } from "../stores/connection";
import { userProfileKey } from "./queries";
import { startTimeZoneReport, type TimeZoneReport } from "./timeZoneReport";

const { reportTimeZone, zone } = vi.hoisted(() => ({
  reportTimeZone: vi.fn(),
  zone: { current: "Europe/Lisbon" },
}));
vi.mock("./clients", () => ({ authClient: { reportTimeZone } }));
vi.mock("../core/reminderForm", () => ({
  deviceTimeZone: () => zone.current,
}));

// The page's document, as a plain event target with a visibility.
let page: EventTarget & { visibilityState: string };
let report: TimeZoneReport | undefined;
let queryClient: QueryClient;

function comeBack() {
  page.visibilityState = "visible";
  page.dispatchEvent(new Event("visibilitychange"));
}

// Lets a refused report's catch run.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("document", page);
  zone.current = "Europe/Lisbon";
  reportTimeZone.mockReset();
  reportTimeZone.mockResolvedValue({});
  queryClient = new QueryClient();
});

afterEach(() => {
  report?.stop();
  report = undefined;
  vi.unstubAllGlobals();
});

describe("startTimeZoneReport", () => {
  it("reports the device's zone each time the socket opens", () => {
    report = startTimeZoneReport(queryClient);
    expect(reportTimeZone).not.toHaveBeenCalled();
    report.opened();
    report.opened();
    expect(reportTimeZone).toHaveBeenCalledTimes(2);
    expect(reportTimeZone).toHaveBeenCalledWith({ timeZone: "Europe/Lisbon" });
  });

  it("reports again on coming back into view only in another zone", () => {
    report = startTimeZoneReport(queryClient);
    report.opened();
    comeBack();
    expect(reportTimeZone).toHaveBeenCalledTimes(1);
    zone.current = "Asia/Tokyo";
    page.visibilityState = "hidden";
    page.dispatchEvent(new Event("visibilitychange"));
    expect(reportTimeZone).toHaveBeenCalledTimes(1);
    comeBack();
    expect(reportTimeZone).toHaveBeenCalledTimes(2);
    expect(reportTimeZone).toHaveBeenLastCalledWith({ timeZone: "Asia/Tokyo" });
    comeBack();
    expect(reportTimeZone).toHaveBeenCalledTimes(2);
  });

  it("tries again on coming back after a report failed", async () => {
    reportTimeZone.mockRejectedValueOnce(new Error("offline"));
    report = startTimeZoneReport(queryClient);
    report.opened();
    await settle();
    comeBack();
    expect(reportTimeZone).toHaveBeenCalledTimes(2);
  });

  it("sends nothing from a device with no zone name", () => {
    zone.current = "";
    report = startTimeZoneReport(queryClient);
    report.opened();
    comeBack();
    expect(reportTimeZone).not.toHaveBeenCalled();
  });

  it("asks for the person's own profile again when a new zone lands", async () => {
    useConnectionStore.getState().setUserId("me");
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    report = startTimeZoneReport(queryClient);
    report.opened();
    await settle();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: userProfileKey("me") });
    // A reconnect in the same zone asks for nothing more; a new zone does.
    report.opened();
    await settle();
    expect(invalidate).toHaveBeenCalledTimes(1);
    zone.current = "Asia/Tokyo";
    report.opened();
    await settle();
    expect(invalidate).toHaveBeenCalledTimes(2);
  });

  it("stops listening once stopped", () => {
    report = startTimeZoneReport(queryClient);
    report.opened();
    report.stop();
    zone.current = "Asia/Tokyo";
    comeBack();
    expect(reportTimeZone).toHaveBeenCalledTimes(1);
  });
});
