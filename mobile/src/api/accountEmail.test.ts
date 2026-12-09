import { Code, ConnectError } from "@connectrpc/connect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cancelEmail, requestEmail, resendEmail } from "./accountEmail";
import { authClient } from "./clients";
import { sessionToken } from "./servers";

vi.mock("./clients", () => ({ authClient: vi.fn() }));
vi.mock("./servers", () => ({ sessionToken: vi.fn() }));

const SERVER = { id: "aaaaaa", origin: "https://stoop.example", name: "Stoop" };
const PENDING = { address: "", pendingAddress: "ada@example.com" };

const token = vi.mocked(sessionToken);
const requestEmailChange = vi.fn();
const resendEmailConfirmation = vi.fn();
const cancelEmailChange = vi.fn();

describe("account email calls", () => {
  beforeEach(() => {
    token.mockReset();
    token.mockResolvedValue("session");
    for (const call of [requestEmailChange, resendEmailConfirmation, cancelEmailChange]) call.mockReset();
    vi.mocked(authClient).mockReset();
    vi.mocked(authClient).mockReturnValue({
      requestEmailChange,
      resendEmailConfirmation,
      cancelEmailChange,
    } as never);
  });

  it("sends the address with the server's session and returns the addresses", async () => {
    requestEmailChange.mockResolvedValue({ email: PENDING });
    expect(await requestEmail(SERVER, "ada@example.com")).toEqual({ state: "done", email: PENDING });
    expect(authClient).toHaveBeenCalledWith(SERVER.origin, "session");
    expect(requestEmailChange.mock.calls[0][0]).toEqual({ address: "ada@example.com" });
  });

  it("resends and cancels", async () => {
    resendEmailConfirmation.mockResolvedValue({});
    cancelEmailChange.mockResolvedValue({ email: { address: "", pendingAddress: "" } });
    expect(await resendEmail(SERVER)).toEqual({ state: "done", email: undefined });
    expect(await cancelEmail(SERVER)).toEqual({ state: "done", email: { address: "", pendingAddress: "" } });
  });

  it("has ended with no session kept here, without asking the server", async () => {
    token.mockResolvedValue(null);
    expect(await requestEmail(SERVER, "ada@example.com")).toEqual({ state: "ended" });
    expect(requestEmailChange).not.toHaveBeenCalled();
  });

  it("has ended when the server says the session is over", async () => {
    resendEmailConfirmation.mockRejectedValue(new ConnectError("no", Code.Unauthenticated));
    expect(await resendEmail(SERVER)).toEqual({ state: "ended" });
  });

  it("asks to confirm when the sign-in is too old", async () => {
    const old = new ConnectError("no", Code.FailedPrecondition, new Headers({ "Stoop-Confirm": "required" }));
    requestEmailChange.mockRejectedValue(old);
    cancelEmailChange.mockRejectedValue(old);
    expect(await requestEmail(SERVER, "ada@example.com")).toEqual({ state: "confirm" });
    expect(await cancelEmail(SERVER)).toEqual({ state: "confirm" });
  });

  it("says a refusal in the server's words", async () => {
    requestEmailChange.mockRejectedValue(new ConnectError("Too many emails. Try later.", Code.ResourceExhausted));
    expect(await requestEmail(SERVER, "ada@example.com")).toEqual({
      state: "failed",
      message: "Too many emails. Try later.",
    });
  });

  it.each([
    ["a network failure", new ConnectError("Network request failed", Code.Unknown)],
    ["a proxy's 503", new ConnectError("HTTP 503", Code.Unavailable)],
    ["a timeout", new ConnectError("the operation timed out", Code.DeadlineExceeded)],
  ])("says an unreachable server plainly on %s", async (_name, err) => {
    requestEmailChange.mockRejectedValue(err);
    expect(await requestEmail(SERVER, "ada@example.com")).toEqual({
      state: "failed",
      message: "Couldn't reach stoop.example. Try again.",
    });
  });

  it("says the server's own Unavailable in its words", async () => {
    const down = "Email is unavailable right now. Try again in a moment.";
    resendEmailConfirmation.mockRejectedValue(new ConnectError(down, Code.Unavailable));
    expect(await resendEmail(SERVER)).toEqual({ state: "failed", message: down });
  });
});
