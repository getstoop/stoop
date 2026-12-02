import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
});

afterEach(() => {
  report?.stop();
  report = undefined;
  vi.unstubAllGlobals();
});

describe("startTimeZoneReport", () => {
  it("reports the device's zone each time the socket opens", () => {
    report = startTimeZoneReport();
    expect(reportTimeZone).not.toHaveBeenCalled();
    report.opened();
    report.opened();
    expect(reportTimeZone).toHaveBeenCalledTimes(2);
    expect(reportTimeZone).toHaveBeenCalledWith({ timeZone: "Europe/Lisbon" });
  });

  it("reports again on coming back into view only in another zone", () => {
    report = startTimeZoneReport();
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
    report = startTimeZoneReport();
    report.opened();
    await settle();
    comeBack();
    expect(reportTimeZone).toHaveBeenCalledTimes(2);
  });

  it("sends nothing from a device with no zone name", () => {
    zone.current = "";
    report = startTimeZoneReport();
    report.opened();
    comeBack();
    expect(reportTimeZone).not.toHaveBeenCalled();
  });

  it("stops listening once stopped", () => {
    report = startTimeZoneReport();
    report.opened();
    report.stop();
    zone.current = "Asia/Tokyo";
    comeBack();
    expect(reportTimeZone).toHaveBeenCalledTimes(1);
  });
});
