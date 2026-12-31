import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { app, zone } = vi.hoisted(() => ({
  app: { listeners: new Set<(state: string) => void>() },
  zone: { current: "Europe/Lisbon" },
}));
vi.mock("react-native", () => ({
  AppState: {
    addEventListener: (_type: string, listener: (state: string) => void) => {
      app.listeners.add(listener);
      return { remove: () => app.listeners.delete(listener) };
    },
  },
}));
vi.mock("@stoop/core/reminderForm", () => ({ deviceTimeZone: () => zone.current }));
const { reportTimeZone } = await import("./timeZoneReport");
type TimeZoneReport = ReturnType<typeof reportTimeZone>;

const appGoes = (state: string) => {
  for (const listener of app.listeners) listener(state);
};
// Lets a refused report's catch run.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("reportTimeZone", () => {
  const send = vi.fn();
  let report: TimeZoneReport | undefined;
  beforeEach(() => {
    zone.current = "Europe/Lisbon";
    send.mockReset();
    send.mockResolvedValue(undefined);
    app.listeners.clear();
  });
  afterEach(() => {
    report?.stop();
    report = undefined;
  });

  it("reports the phone's zone each time the socket opens", () => {
    report = reportTimeZone(send);
    expect(send).not.toHaveBeenCalled();
    report.opened();
    report.opened();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith("Europe/Lisbon");
  });

  it("reports again on coming back to the front only in another zone", () => {
    report = reportTimeZone(send);
    report.opened();
    appGoes("active");
    expect(send).toHaveBeenCalledTimes(1);
    zone.current = "Asia/Tokyo";
    appGoes("inactive");
    appGoes("background");
    expect(send).toHaveBeenCalledTimes(1);
    appGoes("active");
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith("Asia/Tokyo");
    appGoes("active");
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("tries again on coming back after a report failed", async () => {
    send.mockRejectedValueOnce(new Error("offline"));
    report = reportTimeZone(send);
    report.opened();
    await settle();
    appGoes("active");
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("keeps a newer zone's report when an older one fails late", async () => {
    let refuse = (_err: Error) => {};
    send.mockReturnValueOnce(new Promise((_resolve, reject) => (refuse = reject)));
    report = reportTimeZone(send);
    report.opened();
    zone.current = "Asia/Tokyo";
    appGoes("active");
    refuse(new Error("offline"));
    await settle();
    appGoes("active");
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("sends nothing from a phone with no zone name", () => {
    zone.current = "";
    report = reportTimeZone(send);
    report.opened();
    appGoes("active");
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps no listener once stopped", () => {
    report = reportTimeZone(send);
    report.opened();
    report.stop();
    expect(app.listeners.size).toBe(0);
  });
});
