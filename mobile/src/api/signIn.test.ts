import { Code, ConnectError } from "@connectrpc/connect";
import * as WebBrowser from "expo-web-browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authClient } from "./clients";
import { loginErrorText } from "./loginErrors";
import { createAccount, signInErrorText, signInWithProvider } from "./signIn";

vi.mock("./clients", () => ({ authClient: vi.fn() }));
vi.mock("expo-crypto", () => ({
  getRandomValues: (bytes: Uint8Array) => bytes,
  digestStringAsync: async () => "Y2hhbGxlbmdl",
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  CryptoEncoding: { BASE64: "base64" },
}));
vi.mock("expo-linking", () => ({
  parse: (link: string) => {
    const url = new URL(link);
    return { hostname: url.hostname, queryParams: Object.fromEntries(url.searchParams) };
  },
}));
vi.mock("expo-web-browser", () => ({ openAuthSessionAsync: vi.fn() }));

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

// Provider sign-in makes its session over plain JSON rather than a Connect
// client, and the server picks the kind of session from the User-Agent of
// those calls, so both name the app.
describe("provider sign-in", () => {
  const sent = vi.fn();

  beforeEach(() => {
    sent.mockReset();
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      sent(path, new Headers(init?.headers));
      const body = path === "/auth/desktop/start" ? { attempt: "a1" } : { token: "session" };
      return new Response(JSON.stringify(body), { status: 200 });
    });
    vi.mocked(WebBrowser.openAuthSessionAsync).mockResolvedValue({
      type: "success",
      url: `stoop://auth?server=${encodeURIComponent(ORIGIN)}&code=c1`,
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("names the app when it starts the attempt and when it redeems the code", async () => {
    expect(await signInWithProvider(ORIGIN, "google")).toEqual({ kind: "signedIn", token: "session" });
    expect(sent.mock.calls.map(([path, headers]) => [path, headers.get("User-Agent")])).toEqual([
      ["/auth/desktop/start", "Stoop-Mobile/test (ios)"],
      ["/auth/desktop/complete", "Stoop-Mobile/test (ios)"],
    ]);
  });
});
