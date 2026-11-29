import { base64, reduceWaveform } from "@stoop/core/clips";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The request itself is React Native's (api/fetch); here it is caught
// with the form it was handed.
const sent: { url: string; form: FormData; headers: Record<string, string> }[] = [];
let answer = { status: 200, body: JSON.stringify({ id: "file-1", name: "a.m4a", contentType: "audio/mp4", size: 3 }) };
vi.mock("./fetch", () => ({
  uploadWithoutCookies: vi.fn(async (url: string, form: FormData, headers: Record<string, string>) => {
    sent.push({ url, form, headers });
    return answer;
  }),
}));

const { uploadAttachment } = await import("./files");

const file = { uri: "file:///cache/a.m4a", name: "a.m4a", type: "audio/mp4" };

beforeEach(() => {
  sent.length = 0;
  answer = { status: 200, body: JSON.stringify({ id: "file-1", name: "a.m4a", contentType: "audio/mp4", size: 3 }) };
});

describe("uploadAttachment", () => {
  it("posts the channel and the file under the session's token", async () => {
    const uploaded = await uploadAttachment("https://stoop.example", "token", "channel-1", file);
    expect(uploaded.id).toBe("file-1");
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe("https://stoop.example/files/upload");
    expect(sent[0].headers).toEqual({ Authorization: "Bearer token" });
    expect(sent[0].form.get("channel_id")).toBe("channel-1");
    // The name as it is, for the server to use in place of the part's
    // filename, which React Native percent-encodes.
    expect(sent[0].form.get("name")).toBe("a.m4a");
    expect(sent[0].form.has("file")).toBe(true);
  });

  it("sends no clip fields for a picked file", async () => {
    await uploadAttachment("https://stoop.example", "token", "channel-1", file);
    expect(sent[0].form.has("clip")).toBe(false);
    expect(sent[0].form.has("duration_ms")).toBe(false);
    expect(sent[0].form.has("waveform")).toBe(false);
  });

  it("says a recorded clip is one, with its length and its bars", async () => {
    const waveform = reduceWaveform([0.2, 1, 0.4]);
    await uploadAttachment("https://stoop.example", "token", "channel-1", {
      ...file,
      clip: { kind: "voice", durationMs: 4234.6, waveform },
    });
    expect(sent[0].form.get("clip")).toBe("voice");
    expect(sent[0].form.get("duration_ms")).toBe("4235");
    expect(sent[0].form.get("waveform")).toBe(base64(waveform));
  });

  it("names a file with spaces and other letters as it is", async () => {
    const name = "Voice clip 2026-11-29 00.36 – café 100%.m4a";
    await uploadAttachment("https://stoop.example", "token", "channel-1", { ...file, name });
    expect(sent[0].form.get("name")).toBe(name);
  });

  it("fails in the server's words", async () => {
    answer = { status: 400, body: JSON.stringify({ error: "waveform must be 64 bytes" }) };
    await expect(uploadAttachment("https://stoop.example", "token", "channel-1", file)).rejects.toThrow(
      "waveform must be 64 bytes",
    );
    answer = { status: 502, body: "Bad Gateway" };
    await expect(uploadAttachment("https://stoop.example", "token", "channel-1", file)).rejects.toThrow(
      "Upload failed (502)",
    );
  });
});
