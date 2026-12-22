import { describe, expect, it, vi } from "vitest";
import { createEdgeHold } from "./edgeHold";

function held() {
  const toEdge = vi.fn();
  const clock = { now: 5000 };
  return { toEdge, clock, hold: createEdgeHold(toEdge, () => clock.now) };
}

describe("createEdgeHold", () => {
  it("does nothing as the content changes size with nothing arrived", () => {
    const { hold, toEdge } = held();
    hold.resized();
    expect(toEdge).not.toHaveBeenCalled();
  });

  it("goes to the edge at each change of size after several arrive, for a moment", () => {
    const { hold, toEdge, clock } = held();
    hold.arrived(true);
    expect(toEdge).not.toHaveBeenCalled();
    hold.resized();
    clock.now += 900;
    hold.resized();
    expect(toEdge).toHaveBeenCalledTimes(2);
    clock.now += 100;
    hold.resized();
    expect(toEdge).toHaveBeenCalledTimes(2);
  });

  it("leaves a row on its own to slide in, and one after it has", () => {
    const { hold, toEdge, clock } = held();
    hold.arrived(false);
    hold.resized();
    clock.now += 300;
    hold.arrived(false);
    hold.resized();
    expect(toEdge).not.toHaveBeenCalled();
  });

  it("holds from a row that lands while the last one slides in", () => {
    const { hold, toEdge, clock } = held();
    hold.arrived(false);
    clock.now += 100;
    hold.arrived(false);
    hold.resized();
    expect(toEdge).toHaveBeenCalledTimes(1);
  });

  it("lets go as a drag starts, and does not take hold during one", () => {
    const { hold, toEdge } = held();
    hold.arrived(true);
    hold.dragStarted();
    hold.resized();
    hold.arrived(true);
    hold.resized();
    hold.dragEnded();
    hold.resized();
    expect(toEdge).not.toHaveBeenCalled();
    hold.arrived(true);
    hold.resized();
    expect(toEdge).toHaveBeenCalledTimes(1);
  });

  it("lets go when released, and forgets a drag that never said it ended", () => {
    const { hold, toEdge } = held();
    hold.arrived(true);
    hold.release();
    hold.resized();
    expect(toEdge).not.toHaveBeenCalled();
    hold.dragStarted();
    hold.release();
    hold.arrived(true);
    hold.resized();
    expect(toEdge).toHaveBeenCalledTimes(1);
  });
});
