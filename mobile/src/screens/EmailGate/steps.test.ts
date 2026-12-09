import { describe, expect, it } from "vitest";
import { canCancel, canSend, checkedLine, chipShown, startsEditing, stepFor } from "./steps";

describe("stepFor", () => {
  it("follows the gate", () => {
    expect(stepFor("add", false, false)).toBe("add");
    expect(stepFor("sent", false, false)).toBe("sent");
  });

  it("asks for a new sign-in once the server has said so, whatever the gate", () => {
    expect(stepFor("add", true, false)).toBe("confirm");
    expect(stepFor("sent", true, false)).toBe("confirm");
    expect(stepFor("sent", true, true)).toBe("confirm");
  });

  it("shows the field over a link still out while another address is being typed", () => {
    expect(stepFor("sent", false, true)).toBe("add");
    expect(stepFor("add", false, true)).toBe("add");
  });
});

describe("startsEditing", () => {
  it("opens on the field only with an address kept for it", () => {
    expect(startsEditing("")).toBe(false);
    expect(startsEditing("ada@example.com")).toBe(true);
  });

  it("shows the kept address over a link still out, with the way back", () => {
    const step = stepFor("sent", false, startsEditing("ada@example.com"));
    expect(step).toBe("add");
    expect(canCancel("sent", step)).toBe(true);
  });
});

describe("canCancel", () => {
  it("goes back only to a link still out", () => {
    expect(canCancel("sent", "add")).toBe(true);
    expect(canCancel("add", "add")).toBe(false);
    expect(canCancel("sent", "sent")).toBe(false);
    expect(canCancel("sent", "confirm")).toBe(false);
  });
});

describe("canSend", () => {
  it("needs something typed", () => {
    expect(canSend("")).toBe(false);
    expect(canSend("   ")).toBe(false);
    expect(canSend("ada@example.com")).toBe(true);
    // The server says what's wrong with an address, not the app.
    expect(canSend("not an address")).toBe(true);
  });
});

describe("chipShown", () => {
  it("shows the switcher row only with another server to switch to", () => {
    expect(chipShown(0)).toBe(false);
    expect(chipShown(1)).toBe(false);
    expect(chipShown(2)).toBe(true);
    expect(chipShown(5)).toBe(true);
  });
});

describe("checkedLine", () => {
  const unreached = "Couldn't reach stoop.example. Try again.";

  it("says the link is still unopened", () => {
    expect(checkedLine("waiting", unreached)).toEqual({ kind: "note", text: "Not confirmed yet." });
  });

  it("says the server was out of reach, as the step's other actions do", () => {
    expect(checkedLine("unreached", unreached)).toEqual({ kind: "error", text: unreached });
  });

  it("says nothing when the gate shows what was found", () => {
    expect(checkedLine("moved", unreached)).toBeNull();
  });
});
