import { create, toBinary } from "@bufbuild/protobuf";
import { GetInstanceContactResponseSchema } from "@stoop/gen/stoop/instance/v1/instance_pb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { instanceClient } from "./clients";

// The instance service tells anyone its status and only an account its
// contact, so its client goes out both ways: with no credential at all,
// and with the session it was given.

const ORIGIN = "https://stoop.example";

describe("instanceClient", () => {
  const sent = vi.fn();

  beforeEach(() => {
    sent.mockReset();
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      sent(String(input), new Headers(init?.headers), init?.credentials);
      const answer = create(GetInstanceContactResponseSchema, { contact: "admin@stoop.example" });
      return new Response(toBinary(GetInstanceContactResponseSchema, answer), {
        status: 200,
        headers: { "content-type": "application/proto" },
      });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("carries the session it is given as a bearer token, and no cookie", async () => {
    const answer = await instanceClient(ORIGIN, "session").getInstanceContact({});
    expect(answer.contact).toBe("admin@stoop.example");
    const [url, headers, credentials] = sent.mock.calls[0];
    expect(url).toBe(`${ORIGIN}/stoop.instance.v1.InstanceService/GetInstanceContact`);
    expect(headers.get("Authorization")).toBe("Bearer session");
    expect(credentials).toBe("omit");
  });

  it("carries no credential when given none", async () => {
    await instanceClient(ORIGIN).getInstanceContact({});
    const [, headers, credentials] = sent.mock.calls[0];
    expect(headers.has("Authorization")).toBe(false);
    expect(credentials).toBe("omit");
  });
});
