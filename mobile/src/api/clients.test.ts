import { create, toBinary } from "@bufbuild/protobuf";
import { ListInstanceAdminsResponseSchema } from "@stoop/gen/stoop/instance/v1/instance_pb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authClient, instanceClient } from "./clients";

// The instance service tells anyone its status and only an account who
// its admins are, so its client goes out both ways: with no credential at all,
// and with the session it was given.

const ORIGIN = "https://stoop.example";

describe("instanceClient", () => {
  const sent = vi.fn();

  beforeEach(() => {
    sent.mockReset();
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      sent(String(input), new Headers(init?.headers), init?.credentials);
      const answer = create(ListInstanceAdminsResponseSchema, { admins: [{ userId: "u1", username: "ines", owner: true }] });
      return new Response(toBinary(ListInstanceAdminsResponseSchema, answer), {
        status: 200,
        headers: { "content-type": "application/proto" },
      });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("carries the session it is given as a bearer token, and no cookie", async () => {
    const answer = await instanceClient(ORIGIN, "session").listInstanceAdmins({});
    expect(answer.admins.map((admin) => admin.username)).toEqual(["ines"]);
    const [url, headers, credentials] = sent.mock.calls[0];
    expect(url).toBe(`${ORIGIN}/stoop.instance.v1.InstanceService/ListInstanceAdmins`);
    expect(headers.get("Authorization")).toBe("Bearer session");
    expect(headers.get("User-Agent")).toBe("Stoop-Mobile/test (ios)");
    expect(credentials).toBe("omit");
  });

  it("carries no credential when given none", async () => {
    await instanceClient(ORIGIN).listInstanceAdmins({});
    const [, headers, credentials] = sent.mock.calls[0];
    expect(headers.has("Authorization")).toBe(false);
    expect(headers.get("User-Agent")).toBe("Stoop-Mobile/test (ios)");
    expect(credentials).toBe("omit");
  });
});

// The server picks the kind of session it makes from the User-Agent at
// sign-in, so Login, made before there is a session, names the app too.
describe("authClient", () => {
  const sent = vi.fn();

  beforeEach(() => {
    sent.mockReset();
    vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
      sent(new Headers(init?.headers));
      return new Response(new Uint8Array(), { status: 200, headers: { "content-type": "application/proto" } });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("names the app on Login", async () => {
    await authClient(ORIGIN).login({ username: "ines", password: "correct horse" });
    const [headers] = sent.mock.calls[0];
    expect(headers.get("User-Agent")).toBe("Stoop-Mobile/test (ios)");
  });
});
