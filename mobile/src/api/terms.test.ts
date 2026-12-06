import { Code, ConnectError } from "@connectrpc/connect";
import { TERMS_VERSION } from "@stoop/core/terms";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { authClient } from "./clients";
import { sessionToken } from "./servers";
import { acceptTerms } from "./terms";

vi.mock("./clients", () => ({ authClient: vi.fn() }));
vi.mock("./servers", () => ({ sessionToken: vi.fn() }));

const SERVER = { id: "aaaaaa", origin: "https://stoop.example", name: "Stoop" };

const token = vi.mocked(sessionToken);
const accept = vi.fn();

describe("acceptTerms", () => {
  beforeEach(() => {
    token.mockReset();
    token.mockResolvedValue("session");
    accept.mockReset();
    vi.mocked(authClient).mockReset();
    vi.mocked(authClient).mockReturnValue({ acceptTerms: accept } as never);
  });

  it("records the bundled version with the server's session", async () => {
    accept.mockResolvedValue({ acceptedTermsVersion: TERMS_VERSION });
    expect(await acceptTerms(SERVER)).toEqual({ state: "accepted" });
    expect(authClient).toHaveBeenCalledWith(SERVER.origin, "session");
    expect(accept.mock.calls[0][0]).toEqual({ version: TERMS_VERSION });
  });

  it("has ended with no session kept here, without asking the server", async () => {
    token.mockResolvedValue(null);
    expect(await acceptTerms(SERVER)).toEqual({ state: "ended" });
    expect(accept).not.toHaveBeenCalled();
  });

  it("has ended when the server says the session is over", async () => {
    accept.mockRejectedValue(new ConnectError("no", Code.Unauthenticated));
    expect(await acceptTerms(SERVER)).toEqual({ state: "ended" });
  });

  it("says a refusal in the server's words", async () => {
    accept.mockRejectedValue(new ConnectError("version must be at least 1", Code.InvalidArgument));
    expect(await acceptTerms(SERVER)).toEqual({ state: "failed", message: "version must be at least 1" });
  });

  it.each([
    ["an unreachable server", new ConnectError("down", Code.Unavailable)],
    ["a timeout", new ConnectError("slow", Code.DeadlineExceeded)],
    ["anything else", new Error("Network request failed")],
  ])("says the server couldn't be reached on %s", async (_name, err) => {
    accept.mockRejectedValue(err);
    expect(await acceptTerms(SERVER)).toEqual({
      state: "failed",
      message: "Couldn't reach stoop.example. Try again.",
    });
  });
});
