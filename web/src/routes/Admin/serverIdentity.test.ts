import { describe, expect, it } from "vitest";
import {
  contactChanged,
  descriptionLength,
  identitySave,
  oneLine,
  waitForInstanceIcon,
} from "./serverIdentity";

describe("identitySave", () => {
  it("sends only the field that was edited", () => {
    expect(identitySave("Maple Street", null)).toEqual({
      request: { instanceName: "Maple Street" },
    });
    expect(identitySave(null, "Chat for the block.")).toEqual({
      request: { instanceDescription: "Chat for the block." },
    });
  });

  it("trims the name", () => {
    expect(identitySave("  Maple Street ", null)).toEqual({
      request: { instanceName: "Maple Street" },
    });
  });

  it("refuses an empty name on its field", () => {
    expect(identitySave("   ", "Chat for the block.")).toEqual({
      field: "instanceName",
      message: "Enter a server name.",
    });
  });

  it("sends an emptied description, which clears it", () => {
    expect(identitySave(null, "")).toEqual({
      request: { instanceDescription: "" },
    });
  });
});

describe("identitySave: the contact", () => {
  it("sends an edited contact, trimmed, beside the other fields", () => {
    expect(
      identitySave("Maple Street", null, " hello@maple.example ", ""),
    ).toEqual({
      request: {
        instanceName: "Maple Street",
        instanceContact: "hello@maple.example",
      },
    });
  });

  it("leaves the contact out when nobody edited it", () => {
    expect(identitySave("Maple Street", null, null, "a@b.example")).toEqual({
      request: { instanceName: "Maple Street" },
    });
  });

  it("refuses to empty a contact the server has, on its field", () => {
    expect(identitySave(null, null, "  ", "hello@maple.example")).toEqual({
      field: "instanceContact",
      message: "A contact can be changed, but not removed.",
    });
  });

  it("sends nothing for an empty contact where there was none", () => {
    expect(identitySave("Maple Street", null, " ", "")).toEqual({
      request: { instanceName: "Maple Street" },
    });
  });

  it("leaves what a contact may be to the server", () => {
    expect(identitySave(null, null, "maple.example/form", "")).toEqual({
      request: { instanceContact: "maple.example/form" },
    });
  });
});

describe("contactChanged", () => {
  it("is false until the field is edited", () => {
    expect(contactChanged(null, "hello@maple.example")).toBe(false);
    expect(contactChanged(null, undefined)).toBe(false);
  });

  it("compares what would be saved with what the server has", () => {
    expect(contactChanged(" hello@maple.example ", "hello@maple.example")).toBe(
      false,
    );
    expect(contactChanged("https://maple.example", "hello@maple.example")).toBe(
      true,
    );
    expect(contactChanged("", "hello@maple.example")).toBe(true);
    expect(contactChanged("  ", "")).toBe(false);
  });
});

describe("identitySave: the description's length", () => {
  const refusal = {
    field: "instanceDescription",
    message: "The description must be 160 characters or fewer.",
  };

  it("lets 160 characters through and refuses 161", () => {
    expect(identitySave(null, "x".repeat(160))).toEqual({
      request: { instanceDescription: "x".repeat(160) },
    });
    expect(identitySave(null, "x".repeat(161))).toEqual(refusal);
  });

  it("counts an emoji as one character", () => {
    expect("🌳".repeat(160).length).toBe(320);
    expect("request" in identitySave(null, "🌳".repeat(160))).toBe(true);
    expect(identitySave(null, "🌳".repeat(161))).toEqual(refusal);
  });

  it("counts a run of spaces as the one space the server keeps", () => {
    const spaced = `${"x".repeat(80)}${" ".repeat(40)}${"y".repeat(79)}  `;
    expect(spaced.length).toBe(201);
    expect("request" in identitySave(null, spaced)).toBe(true);
    expect(identitySave(null, `${spaced}zz`)).toEqual(refusal);
  });
});

describe("descriptionLength", () => {
  it("counts characters of the line the server keeps", () => {
    expect(descriptionLength("")).toBe(0);
    expect(descriptionLength("  Chat for\n the   block. ")).toBe(19);
    expect(descriptionLength("🌳🌳 a")).toBe(4);
  });
});

describe("oneLine", () => {
  it("reads a description as the server keeps it", () => {
    expect(oneLine("  Chat for\n the   block. ")).toBe("Chat for the block.");
    expect(oneLine(" \n ")).toBe("");
  });
});

describe("waitForInstanceIcon", () => {
  const statuses = (...ids: (string | Error)[]) => {
    let reads = 0;
    return {
      read: async () => {
        const next = ids[Math.min(reads++, ids.length - 1)];
        if (next instanceof Error) throw next;
        return { instanceIconFileId: next };
      },
      reads: () => reads,
    };
  };

  it("answers at once when the status already names the upload", async () => {
    const status = statuses("new");
    let waits = 0;
    const wait = async () => void waits++;
    expect(await waitForInstanceIcon("new", status.read, { wait })).toBe(true);
    expect(waits).toBe(0);
  });

  it("reads again until the status names the upload", async () => {
    const status = statuses("old", "old", "new");
    let waits = 0;
    const wait = async () => void waits++;
    expect(await waitForInstanceIcon("new", status.read, { wait })).toBe(true);
    expect(status.reads()).toBe(3);
    expect(waits).toBe(2);
  });

  it("takes a failed read for not yet", async () => {
    const status = statuses("old", new Error("network"), "new");
    const wait = async () => {};
    expect(await waitForInstanceIcon("new", status.read, { wait })).toBe(true);
    expect(status.reads()).toBe(3);
  });

  it("gives up after twenty reads, failed ones included", async () => {
    const status = statuses("old", new Error("network"));
    const wait = async () => {};
    expect(await waitForInstanceIcon("new", status.read, { wait })).toBe(false);
    expect(status.reads()).toBe(20);
  });

  it("stops reading once the signal aborts", async () => {
    const status = statuses("old");
    const controller = new AbortController();
    const wait = async () => controller.abort();
    expect(
      await waitForInstanceIcon("new", status.read, {
        wait,
        signal: controller.signal,
      }),
    ).toBe(false);
    expect(status.reads()).toBe(1);
  });

  it("hands each read the signal, so leaving cancels one in flight", async () => {
    const controller = new AbortController();
    const seen: (AbortSignal | undefined)[] = [];
    const read = async (signal?: AbortSignal) => {
      seen.push(signal);
      return { instanceIconFileId: "new" };
    };
    await waitForInstanceIcon("new", read, { signal: controller.signal });
    expect(seen).toEqual([controller.signal]);
  });

  it("cuts its own wait short on abort", async () => {
    const status = statuses("old");
    const controller = new AbortController();
    const started = Date.now();
    const waiting = waitForInstanceIcon("new", status.read, {
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 10);
    expect(await waiting).toBe(false);
    expect(Date.now() - started).toBeLessThan(900);
  });
});
