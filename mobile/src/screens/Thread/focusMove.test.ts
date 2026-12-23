import { message } from "@stoop/core/channelLog/testing";
import { describe, expect, it } from "vitest";
import { focusMove } from "./focusMove";

const replies = ["a", "b", "c"].map((id) => message(id));

describe("focusMove", () => {
  it("stays with no reply named, or with the one the thread opened with, loaded or not", () => {
    expect(focusMove(undefined, undefined, replies)).toEqual({ do: "stay" });
    expect(focusMove("b", "b", replies)).toEqual({ do: "stay" });
    expect(focusMove("z", "z", replies)).toEqual({ do: "stay" });
  });

  it("lands on a new one among the replies loaded", () => {
    expect(focusMove("c", undefined, replies)).toEqual({ do: "land", id: "c" });
    expect(focusMove("c", "a", replies)).toEqual({ do: "land", id: "c" });
  });

  it("loads the page around one that isn't, then lands on it", () => {
    expect(focusMove("d", "a", replies)).toEqual({ do: "load", id: "d" });
    expect(focusMove("d", "a", [...replies, message("d")])).toEqual({ do: "land", id: "d" });
  });

  it("goes to each once: the same one named again moves nothing, one from before another does", () => {
    expect(focusMove("d", "d", [...replies, message("d")])).toEqual({ do: "stay" });
    expect(focusMove("a", "d", replies)).toEqual({ do: "land", id: "a" });
  });
});
