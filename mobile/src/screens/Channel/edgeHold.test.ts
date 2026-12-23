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
    hold.arrived(true, true);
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
    hold.arrived(false, true);
    hold.resized();
    clock.now += 300;
    hold.arrived(false, true);
    hold.resized();
    expect(toEdge).not.toHaveBeenCalled();
  });

  it("holds from a row that lands while the last one slides in", () => {
    const { hold, toEdge, clock } = held();
    hold.arrived(false, true);
    clock.now += 100;
    hold.arrived(false, true);
    hold.resized();
    expect(toEdge).toHaveBeenCalledTimes(1);
  });

  // The first row is tall: it pushed the list past where it counts as at
  // the edge, and is still sliding in.
  it("holds from a row that lands while a tall one slides in", () => {
    const { hold, toEdge, clock } = held();
    hold.arrived(false, true);
    clock.now += 150;
    hold.arrived(false, false);
    hold.resized();
    expect(toEdge).toHaveBeenCalledTimes(1);
  });

  it("holds for longer when more arrives while it holds, wherever the list is", () => {
    const { hold, toEdge, clock } = held();
    hold.arrived(true, true);
    clock.now += 900;
    hold.arrived(true, false);
    clock.now += 900;
    hold.resized();
    expect(toEdge).toHaveBeenCalledTimes(1);
  });

  it("does not take hold for what arrives away from the edge", () => {
    const { hold, toEdge, clock } = held();
    hold.arrived(true, false);
    hold.resized();
    hold.arrived(false, true);
    clock.now += 300;
    hold.arrived(true, false);
    hold.resized();
    expect(toEdge).not.toHaveBeenCalled();
  });

  it("does not take the reader back once they have dragged away, or been sent elsewhere", () => {
    for (const leave of ["drag", "release"] as const) {
      const { hold, toEdge, clock } = held();
      hold.arrived(false, true);
      if (leave === "drag") {
        hold.dragStarted();
        hold.dragEnded();
      } else hold.release();
      clock.now += 100;
      hold.arrived(true, false);
      hold.resized();
      expect(toEdge).not.toHaveBeenCalled();
    }
  });

  it("lets go as a drag starts, and does not take hold during one", () => {
    const { hold, toEdge } = held();
    hold.arrived(true, true);
    hold.dragStarted();
    hold.resized();
    hold.arrived(true, true);
    hold.resized();
    hold.dragEnded();
    hold.resized();
    expect(toEdge).not.toHaveBeenCalled();
    hold.arrived(true, true);
    hold.resized();
    expect(toEdge).toHaveBeenCalledTimes(1);
  });

  it("lets go when released, and forgets a drag that never said it ended", () => {
    const { hold, toEdge } = held();
    hold.arrived(true, true);
    hold.release();
    hold.resized();
    expect(toEdge).not.toHaveBeenCalled();
    hold.dragStarted();
    hold.release();
    hold.arrived(true, true);
    hold.resized();
    expect(toEdge).toHaveBeenCalledTimes(1);
  });

  it("says it holds while a row slides in and while the list is held, and not once let go", () => {
    const { hold, clock } = held();
    expect(hold.holding()).toBe(false);
    hold.arrived(false, true);
    expect(hold.holding()).toBe(true);
    clock.now += 300;
    expect(hold.holding()).toBe(false);
    hold.arrived(true, true);
    clock.now += 900;
    expect(hold.holding()).toBe(true);
    hold.dragStarted();
    expect(hold.holding()).toBe(false);
  });

  it("does not hold for what arrives away from the edge", () => {
    const { hold } = held();
    hold.arrived(true, false);
    expect(hold.holding()).toBe(false);
  });
});
