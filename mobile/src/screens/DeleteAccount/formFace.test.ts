import { describe, expect, it } from "vitest";
import { formFace } from "./formFace";

describe("formFace", () => {
  it("offers Delete once the sign-in is known recent and the bots are in", () => {
    expect(formFace(null, "recent", false, false)).toEqual({ line: null, signInFirst: false, waiting: false });
  });

  it("waits while how recent the sign-in is is still asked", () => {
    expect(formFace(null, "asking", false, false)).toEqual({ line: null, signInFirst: false, waiting: true });
  });

  it("waits while the bots are asked, or a delete is out", () => {
    expect(formFace(null, "recent", false, true).waiting).toBe(true);
    expect(formFace(null, "recent", true, false).waiting).toBe(true);
  });

  it("asks to sign in again from the start when the sign-in is too old", () => {
    expect(formFace(null, "old", false, false)).toEqual({
      line: { kind: "confirm" },
      signInFirst: true,
      waiting: false,
    });
  });

  it("says a too-old sign-in over an earlier error, once the window has closed", () => {
    const face = formFace({ kind: "error", text: "You are the last admin." }, "old", false, false);
    expect(face.line).toEqual({ kind: "confirm" });
    expect(face.signInFirst).toBe(true);
  });

  it("keeps the Delete button, waiting, when the window closes while a delete is out", () => {
    expect(formFace(null, "old", true, false)).toEqual({ line: null, signInFirst: false, waiting: true });
  });

  it("says an ended session rather than a too-old one", () => {
    expect(formFace({ kind: "ended" }, "old", false, false)).toEqual({
      line: { kind: "ended" },
      signInFirst: true,
      waiting: false,
    });
  });

  it("leaves it to the press when how recent can't be had", () => {
    expect(formFace(null, "unknown", false, false)).toEqual({ line: null, signInFirst: false, waiting: false });
  });

  it("still asks to sign in again when the server refused a press as too old", () => {
    expect(formFace({ kind: "confirm" }, "recent", false, false).signInFirst).toBe(true);
  });

  it("says the server's other refusals with Delete still offered", () => {
    expect(formFace({ kind: "error", text: "You are the last admin." }, "recent", false, false)).toEqual({
      line: { kind: "error", text: "You are the last admin." },
      signInFirst: false,
      waiting: false,
    });
  });
});
