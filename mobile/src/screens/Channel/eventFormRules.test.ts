import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { newEventForm } from "@stoop/core/eventForm";
import { ChannelSchema } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { FieldViolationSchema } from "@stoop/gen/stoop/common/v1/field_violation_pb";
import { describe, expect, it } from "vitest";
import { eventRefusal, lateRefusalText, problemShown, whoSeesEvent, withRoomChosen } from "./eventFormRules";

const refused = (message: string, code: Code, field?: string) =>
  new ConnectError(
    message,
    code,
    undefined,
    field === undefined ? undefined : [{ desc: FieldViolationSchema, value: create(FieldViolationSchema, { field }) }],
  );

describe("problemShown", () => {
  it("says a long title or a past start at once", () => {
    expect(problemShown("long", { tried: false, visited: false })).toBe(true);
    expect(problemShown("past", { tried: false, visited: false })).toBe(true);
    expect(problemShown("overWithoutEnd", { tried: false, visited: false })).toBe(true);
  });

  it("holds an empty field or a bad link until it is left or a submit is tried", () => {
    expect(problemShown("empty", { tried: false, visited: false })).toBe(false);
    expect(problemShown("notWeb", { tried: false, visited: false })).toBe(false);
    expect(problemShown("notWeb", { tried: false, visited: true })).toBe(true);
    expect(problemShown("empty", { tried: true, visited: false })).toBe(true);
  });
});

describe("withRoomChosen", () => {
  it("chooses the first room for a form on Voice room with none", () => {
    expect(withRoomChosen(newEventForm(), "r1", true)).toMatchObject({ placeKind: "voice", voiceChannelId: "r1" });
  });

  it("moves a new form with no room to use to In person", () => {
    expect(withRoomChosen(newEventForm(), undefined, true).placeKind).toBe("address");
  });

  it("leaves an edit with no room to use on Voice room", () => {
    const form = newEventForm();
    expect(withRoomChosen(form, undefined, false)).toBe(form);
  });

  it("leaves a chosen room or another kind as it is", () => {
    const chosen = newEventForm({ voiceChannelId: "r2" });
    expect(withRoomChosen(chosen, "r1", true)).toBe(chosen);
    const link = newEventForm({ placeKind: "link" });
    expect(withRoomChosen(link, "r1", true)).toBe(link);
  });
});

describe("whoSeesEvent", () => {
  it("names the space for a public channel and the channel for a private one", () => {
    expect(whoSeesEvent(create(ChannelSchema, { name: "general" }), "Maple Street")).toBe(
      "Everyone in Maple Street can see this event, because #general is a public channel.",
    );
    expect(whoSeesEvent(create(ChannelSchema, { name: "board", private: true }), "Maple Street")).toBe(
      "Only members of #board can see this event, because it is a private channel.",
    );
  });
});

describe("lateRefusalText", () => {
  it("gives the server's words, or says an older server needs an update", () => {
    expect(lateRefusalText(refused("only admins can post here", Code.PermissionDenied))).toBe(
      "only admins can post here",
    );
    expect(lateRefusalText(refused("unimplemented", Code.Unimplemented))).toBe("This server needs an update first.");
  });
});

describe("eventRefusal", () => {
  it("puts a refusal that names a field on it, as a sentence", () => {
    expect(eventRefusal(refused("link must be a web address", Code.InvalidArgument, "place.link"), "Lead")).toEqual({
      field: "link",
      text: "Link must be a web address.",
    });
    expect(eventRefusal(refused("start has passed", Code.InvalidArgument, "starts_at"), "Lead")).toEqual({
      field: "start",
      text: "Start has passed.",
    });
    expect(eventRefusal(refused("no such room", Code.InvalidArgument, "place.voice_channel_id"), "Lead")).toEqual({
      field: "room",
      text: "No such room.",
    });
  });

  it("says one that names no field over the button, after the lead", () => {
    expect(eventRefusal(refused("only admins can post here", Code.PermissionDenied), "Couldn't create the event")).toEqual({
      field: null,
      text: "Couldn't create the event. Only admins can post here.",
    });
  });

  it("asks to try again when the server was not reached", () => {
    expect(eventRefusal(refused("fetch failed", Code.Unavailable), "Couldn't save the event")).toEqual({
      field: null,
      text: "Couldn't save the event. Try again.",
    });
    expect(eventRefusal(new TypeError("Network request failed"), "Couldn't save the event").text).toBe(
      "Couldn't save the event. Try again.",
    );
  });

  it("says an older server needs an update", () => {
    expect(eventRefusal(refused("unimplemented", Code.Unimplemented), "Lead")).toEqual({
      field: null,
      text: "This server needs an update first.",
    });
  });
});
