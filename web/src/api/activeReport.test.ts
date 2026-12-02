import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useVoiceStore } from "../stores/voice";
import { type ActiveReport, startActiveReport } from "./activeReport";

// The page's window, as a plain event target, and a socket that is open
// unless a test closes it.
let open: boolean;
let send: ReturnType<typeof vi.fn<() => boolean>>;
let report: ActiveReport | undefined;

function input(name = "pointermove") {
  window.dispatchEvent(new Event(name));
}

function joinCall() {
  useVoiceStore.setState({
    connection: { spaceId: "s1", channelId: "c1", status: "connected" },
  });
}

function leaveCall() {
  useVoiceStore.setState({ connection: null });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", new EventTarget());
  open = true;
  send = vi.fn(() => open);
  leaveCall();
});

afterEach(() => {
  report?.stop();
  report = undefined;
  leaveCall();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("startActiveReport", () => {
  it("reports on the first input", () => {
    report = startActiveReport(send);
    expect(send).not.toHaveBeenCalled();
    input("keydown");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("reports once a minute at most while input goes on", () => {
    report = startActiveReport(send);
    input();
    vi.advanceTimersByTime(59_000);
    input("wheel");
    input("touchstart");
    expect(send).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1_000);
    input("pointerdown");
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("reports on the first input after the socket opens again", () => {
    report = startActiveReport(send);
    input();
    vi.advanceTimersByTime(10_000);
    report.opened();
    input();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("does not count a report the closed socket could not send", () => {
    report = startActiveReport(send);
    open = false;
    input();
    open = true;
    vi.advanceTimersByTime(1_000);
    input();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.results.map((result) => result.value)).toEqual([
      false,
      true,
    ]);
  });

  it("reports on joining a call and once a minute until it ends", () => {
    report = startActiveReport(send);
    joinCall();
    expect(send).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(send).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(60_000);
    expect(send).toHaveBeenCalledTimes(3);
    leaveCall();
    vi.advanceTimersByTime(180_000);
    expect(send).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reports at once when the socket opens again mid-call", () => {
    joinCall();
    report = startActiveReport(send);
    expect(send).toHaveBeenCalledTimes(1);
    report.opened();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("removes its listeners and timer when stopped", () => {
    report = startActiveReport(send);
    joinCall();
    report.stop();
    report = undefined;
    send.mockClear();
    input();
    vi.advanceTimersByTime(180_000);
    leaveCall();
    joinCall();
    expect(send).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
