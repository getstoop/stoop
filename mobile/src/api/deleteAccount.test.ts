import { Code, ConnectError } from "@connectrpc/connect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { authClient } from "./clients";
import { deleteAccount } from "./deleteAccount";
import { sessionToken } from "./servers";

vi.mock("./clients", () => ({ authClient: vi.fn() }));
vi.mock("./servers", () => ({ sessionToken: vi.fn() }));

const SERVER = { id: "aaaaaa", origin: "https://stoop.example", name: "Stoop" };

const token = vi.mocked(sessionToken);
const call = vi.fn();

describe("deleteAccount", () => {
  beforeEach(() => {
    token.mockReset();
    token.mockResolvedValue("session");
    call.mockReset();
    vi.mocked(authClient).mockReset();
    vi.mocked(authClient).mockReturnValue({ deleteAccount: call } as never);
  });

  it("deletes with the server's session", async () => {
    call.mockResolvedValue({});
    expect(await deleteAccount(SERVER)).toEqual({ state: "done" });
    expect(authClient).toHaveBeenCalledWith(SERVER.origin, "session");
  });

  it("has ended with no session kept here, without asking the server", async () => {
    token.mockResolvedValue(null);
    expect(await deleteAccount(SERVER)).toEqual({ state: "ended" });
    expect(call).not.toHaveBeenCalled();
  });

  it("has ended when the server says the session is over", async () => {
    call.mockRejectedValue(new ConnectError("no", Code.Unauthenticated));
    expect(await deleteAccount(SERVER)).toEqual({ state: "ended" });
  });

  it("asks to sign in again when the sign-in is too old", async () => {
    call.mockRejectedValue(
      new ConnectError("no", Code.FailedPrecondition, new Headers({ "Stoop-Confirm": "required" })),
    );
    expect(await deleteAccount(SERVER)).toEqual({ state: "confirm" });
  });

  it("says the owner's or the last admin's refusal in the server's words", async () => {
    call.mockRejectedValue(new ConnectError("You are the last admin.", Code.FailedPrecondition));
    expect(await deleteAccount(SERVER)).toEqual({ state: "failed", message: "You are the last admin." });
  });

  it("says an unreachable server plainly", async () => {
    call.mockRejectedValue(new ConnectError("Network request failed", Code.Unknown));
    expect(await deleteAccount(SERVER)).toEqual({
      state: "failed",
      message: "Couldn't reach stoop.example. Try again.",
    });
  });
});
