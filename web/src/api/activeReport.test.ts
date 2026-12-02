import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useVoiceStore } from "../stores/voice";
import { type ActiveReport, startActiveReport } from "./activeReport";
import type { StoopBridge } from "./platform";

// The page's window, as a plain event target, and a socket that is open
// unless a test closes it.
let open: boolean;
let send: ReturnType<typeof vi.fn<() => boolean>>;
let report: ActiveReport | undefined;

function input(name = "pointermove") {
  window.dispatchEvent(new Event(name));
}

// A desktop shell that says when the computer is in use: the handler the
// page gave it, until the page unsubscribes.
let systemActive: (() => void) | undefined;

function inShell() {
  window.stoop = {
    onSystemActive: (handler: () => void) => {
      systemActive = handler;
      return () => {
        systemActive = undefined;
      };
    },
  } as unknown as StoopBridge;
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
  systemActive = undefined;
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

  describe("in a shell that says when the computer is in use", () => {
    it("reports when the shell says so, and ignores page input", () => {
      inShell();
      report = startActiveReport(send);
      input("keydown");
      input();
      expect(send).not.toHaveBeenCalled();
      systemActive?.();
      expect(send).toHaveBeenCalledTimes(1);
    });

    it("reports a signal that lands a moment early, not a repeat", () => {
      inShell();
      report = startActiveReport(send);
      systemActive?.();
      vi.advanceTimersByTime(5_000);
      systemActive?.();
      expect(send).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(54_900);
      systemActive?.();
      expect(send).toHaveBeenCalledTimes(2);
    });

    it("reports on the first signal after the socket opens again", () => {
      inShell();
      report = startActiveReport(send);
      systemActive?.();
      report.opened();
      systemActive?.();
      expect(send).toHaveBeenCalledTimes(2);
    });

    it("still reports a call once a minute, and no more", () => {
      inShell();
      report = startActiveReport(send);
      joinCall();
      vi.advanceTimersByTime(35_000);
      systemActive?.();
      vi.advanceTimersByTime(25_000);
      expect(send).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(35_000);
      systemActive?.();
      expect(send).toHaveBeenCalledTimes(2);
      leaveCall();
      systemActive?.();
      expect(send).toHaveBeenCalledTimes(3);
    });

    it("stops listening to the shell when stopped", () => {
      inShell();
      report = startActiveReport(send);
      report.stop();
      report = undefined;
      expect(systemActive).toBeUndefined();
    });
  });
});
