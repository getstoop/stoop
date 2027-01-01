import { create } from "@bufbuild/protobuf";
import {
  AttachmentSchema,
  MessageSchema,
  PollSchema,
  ScheduledEventSchema,
  SystemEventSchema,
} from "@stoop/gen/stoop/chat/v1/message_pb";
import { describe, expect, it } from "vitest";
import { briefImages, briefLabel, briefWords } from "./brief";

const file = (name: string, contentType: string, fields = {}) =>
  create(AttachmentSchema, { fileId: name, name, contentType, ...fields });
const message = (fields: Parameters<typeof create<typeof MessageSchema>>[1]) => create(MessageSchema, fields);
const photo = file("porch.jpg", "image/jpeg");
const plan = file("plan.pdf", "application/pdf");

describe("briefImages", () => {
  it("holds the first four images and no other file", () => {
    const images = ["1", "2", "3", "4", "5"].map((name) => file(`${name}.png`, "image/png"));
    const names = briefImages(message({ attachments: [plan, ...images] })).map((image) => image.name);
    expect(names).toEqual(["1.png", "2.png", "3.png", "4.png"]);
  });

  it("leaves out an expired one", () => {
    expect(briefImages(message({ attachments: [file("old.png", "image/png", { expired: true })] }))).toEqual([]);
  });
});

describe("briefWords", () => {
  it("is the words without their markup, a spoiler's covered", () => {
    expect(briefWords(message({ content: "**Dinner** at\nseven, ||surprise||" }))).toBe("Dinner at seven, spoiler");
  });

  it("is a poll's, an event's and a reminder's line", () => {
    const poll = create(SystemEventSchema, { kind: { case: "poll", value: create(PollSchema, { question: "Which?" }) } });
    expect(briefWords(message({ event: poll }))).toBe("Poll: Which?");
    const card = create(SystemEventSchema, {
      kind: { case: "scheduledEvent", value: create(ScheduledEventSchema, { title: "Potluck" }) },
    });
    expect(briefWords(message({ event: card }))).toBe("Event: Potluck");
    const reminder = create(SystemEventSchema, { kind: { case: "reminder", value: {} } });
    expect(briefWords(message({ event: reminder, content: "bins out" }))).toBe("Reminder: bins out");
  });

  it("names the first file only when there are neither words nor images", () => {
    expect(briefWords(message({ attachments: [plan] }))).toBe("📎 plan.pdf");
    expect(briefWords(message({ attachments: [plan, photo] }))).toBe("");
    expect(briefWords(message({ content: "the plan", attachments: [plan] }))).toBe("the plan");
  });
});

describe("briefLabel", () => {
  it("says who, where and when, then the words", () => {
    expect(briefLabel(message({ content: "on my way" }), "June", "general", "9:31 AM")).toBe(
      "June in #general, 9:31 AM: on my way",
    );
  });

  it("names the images when there are no words", () => {
    expect(briefLabel(message({ attachments: [photo] }), "June", "general", "9:31 AM")).toBe(
      "June in #general, 9:31 AM: porch.jpg",
    );
  });
});
