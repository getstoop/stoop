import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { app } = vi.hoisted(() => ({
  app: { state: "active", listeners: new Set<(state: string) => void>() },
}));
vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return app.state;
    },
    addEventListener: (_type: string, listener: (state: string) => void) => {
      app.listeners.add(listener);
      return { remove: () => app.listeners.delete(listener) };
    },
  },
}));
const { REPORT_EVERY_MS, reportActive } = await import("./activeReport");

const appGoes = (state: string) => {
  app.state = state;
  for (const listener of app.listeners) listener(state);
};
const wait = (ms: number) => vi.advanceTimersByTime(ms);

describe("reportActive", () => {
  const send = vi.fn();
  let calling = false;
  beforeEach(() => {
    vi.useFakeTimers();
    send.mockReset();
    app.state = "active";
    app.listeners.clear();
    calling = false;
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const start = () => reportActive(send, () => calling);

  it("reports when the socket opens in front, and once a minute after", () => {
    const report = start();
    expect(send).not.toHaveBeenCalled();
    report.opened();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith({ payload: { case: "active", value: {} } });
    wait(REPORT_EVERY_MS - 1);
    expect(send).toHaveBeenCalledTimes(1);
    wait(1);
    expect(send).toHaveBeenCalledTimes(2);
    wait(2 * REPORT_EVERY_MS);
    expect(send).toHaveBeenCalledTimes(4);
    report.stop();
  });

  it("says nothing while the app is not in front", () => {
    app.state = "inactive";
    const report = start();
    report.opened();
    wait(5 * REPORT_EVERY_MS);
    appGoes("background");
    wait(5 * REPORT_EVERY_MS);
    expect(send).not.toHaveBeenCalled();
    report.stop();
  });

  it("stops reporting on leaving the front, and reports at once on coming back", () => {
    const report = start();
    report.opened();
    send.mockClear();
    wait(REPORT_EVERY_MS / 2);
    appGoes("inactive");
    wait(3 * REPORT_EVERY_MS);
    expect(send).not.toHaveBeenCalled();
    wait(REPORT_EVERY_MS / 4);
    appGoes("active");
    expect(send).toHaveBeenCalledTimes(1);
    // The minute starts again from there.
    wait(REPORT_EVERY_MS - 1);
    expect(send).toHaveBeenCalledTimes(1);
    wait(1);
    expect(send).toHaveBeenCalledTimes(2);
    report.stop();
  });

  it("reports at once on a reopen, not a minute after the one dropped", () => {
    const report = start();
    report.opened();
    send.mockClear();
    wait(REPORT_EVERY_MS / 2);
    // A drop and a reopen half a minute in: the reopen is what speaks.
    report.opened();
    expect(send).toHaveBeenCalledTimes(1);
    wait(REPORT_EVERY_MS / 2);
    expect(send).toHaveBeenCalledTimes(1);
    wait(REPORT_EVERY_MS / 2);
    expect(send).toHaveBeenCalledTimes(2);
    report.stop();
  });

  it("reports once a minute in a call while the app is not in front", () => {
    app.state = "inactive";
    calling = true;
    const report = start();
    report.opened();
    expect(send).toHaveBeenCalledTimes(1);
    wait(2 * REPORT_EVERY_MS);
    expect(send).toHaveBeenCalledTimes(3);
    calling = false;
    wait(2 * REPORT_EVERY_MS);
    expect(send).toHaveBeenCalledTimes(3);
    report.stop();
  });

  it("says nothing and keeps no timer or listener once stopped", () => {
    const report = start();
    report.opened();
    report.stop();
    send.mockClear();
    expect(vi.getTimerCount()).toBe(0);
    expect(app.listeners.size).toBe(0);
    appGoes("active");
    wait(5 * REPORT_EVERY_MS);
    expect(send).not.toHaveBeenCalled();
  });
});
