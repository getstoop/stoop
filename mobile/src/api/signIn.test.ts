import { Code, ConnectError } from "@connectrpc/connect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { authClient } from "./clients";
import { loginErrorText } from "./loginErrors";
import { createAccount, signInErrorText } from "./signIn";

vi.mock("./clients", () => ({ authClient: vi.fn() }));
vi.mock("expo-crypto", () => ({}));
vi.mock("expo-linking", () => ({}));
vi.mock("expo-web-browser", () => ({}));

// A server closed to new accounts makes none
// (internal/auth/registration.go). The invite screen and sign-in's
// Create account both make theirs with createAccount and show
// signInErrorText of what it throws, so the server's sentence reaches the
// person as it was sent, with nothing added.

const ORIGIN = "https://stoop.example";
const CLOSED = "this server isn't accepting new accounts";

const register = vi.fn();
const login = vi.fn();

describe("a server that isn't taking new accounts", () => {
  beforeEach(() => {
    register.mockReset();
    login.mockReset();
    vi.mocked(authClient).mockReset();
    vi.mocked(authClient).mockReturnValue({ register, login } as never);
  });

  it.each([
    ["with an invite", "k3v9"],
    ["without one", ""],
  ])("refuses a new account %s in the server's words, and signs nobody in", async (_, invite) => {
    register.mockRejectedValue(new ConnectError(CLOSED, Code.PermissionDenied));
    const refusal = await createAccount(ORIGIN, "tomas", "correct horse", invite).catch((err) => err);
    expect(signInErrorText(refusal)).toBe(CLOSED);
    expect(register).toHaveBeenCalledWith({ username: "tomas", password: "correct horse", inviteCode: invite });
    expect(login).not.toHaveBeenCalled();
  });

  it("says so of a login provider's sign-up too", () => {
    expect(loginErrorText("closed")).toBe("This server isn't accepting new accounts.");
  });
});
