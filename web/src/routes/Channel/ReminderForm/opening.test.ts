import { describe, expect, it } from "vitest";
import { withTypedMentions } from "../../../core/mentions";
import { openingForm } from "./opening";

const SAM = "11111111-1111-4111-8111-111111111111";
const DESIGN = "22222222-2222-4222-8222-222222222222";
const none = { members: new Map(), groups: new Map(), channels: new Map() };

describe("openingForm", () => {
  it("shows the composer's tokens as handles and keeps them as picked", () => {
    const { form, picked } = openingForm(
      `  ping <@u:${SAM}:sam> and <@g:${DESIGN}:design>  `,
    );
    expect(form.text).toBe("ping @sam and @design");
    expect(picked).toEqual([
      { kind: "person", id: SAM, handle: "sam" },
      { kind: "group", id: DESIGN, handle: "design" },
    ]);
    // Set writes them back as they were, names loaded or not.
    expect(withTypedMentions(form.text, none, picked)).toBe(
      `ping <@u:${SAM}:sam> and <@g:${DESIGN}:design>`,
    );
  });

  it("keeps a mention apart from a word right after it", () => {
    const { form, picked } = openingForm(`ping <@u:${SAM}:sam>_ops now`);
    expect(form.text).toBe("ping @sam _ops now");
    expect(withTypedMentions(form.text, none, picked)).toBe(
      `ping <@u:${SAM}:sam> _ops now`,
    );
  });

  it("keeps two mentions side by side apart", () => {
    const pair = `<@u:${SAM}:sam><@g:${DESIGN}:design>`;
    const { form, picked } = openingForm(pair);
    expect(form.text).toBe("@sam @design");
    expect(withTypedMentions(form.text, none, picked)).toBe(
      `<@u:${SAM}:sam> <@g:${DESIGN}:design>`,
    );
  });

  it("keeps a mention apart from a word right before it", () => {
    const { form, picked } = openingForm(`Call<@u:${SAM}:sam>`);
    expect(form.text).toBe("Call @sam");
    expect(withTypedMentions(form.text, none, picked)).toBe(
      `Call <@u:${SAM}:sam>`,
    );
  });

  it("opens empty with nothing picked", () => {
    expect(openingForm("")).toMatchObject({ form: { text: "" }, picked: [] });
  });
});
