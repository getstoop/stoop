import { create } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { RECENT_SIGN_IN_MS } from "@stoop/core/recentSignIn";
import { SessionSchema } from "@stoop/gen/stoop/auth/v1/auth_pb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authClient } from "./clients";
import { sessionToken } from "./servers";
import { loadRecentWindow } from "./sessions";

vi.mock("./clients", () => ({ authClient: vi.fn() }));
vi.mock("./servers", () => ({ sessionToken: vi.fn() }));

const SERVER = { id: "aaaaaa", origin: "https://stoop.example", name: "Stoop" };
const signedIn = Date.parse("2026-12-19T12:00:00Z");
const minutes = (count: number) => count * 60 * 1000;

const token = vi.mocked(sessionToken);
const call = vi.fn();

// ListSessions answering with these sessions, and a Date header when given.
function answer(sessions: unknown[], date?: string) {
  call.mockImplementation(async (_req, options: { onHeader?: (headers: Headers) => void }) => {
    options.onHeader?.(new Headers(date ? { date } : {}));
    return { sessions };
  });
}

describe("loadRecentWindow", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(signedIn);
    token.mockReset();
    token.mockResolvedValue("session");
    call.mockReset();
    vi.mocked(authClient).mockReset();
    vi.mocked(authClient).mockReturnValue({ listSessions: call } as never);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is when the current session's window ends, asked with its token", async () => {
    answer(
      [
        create(SessionSchema, { createdAt: timestampFromMs(signedIn + 5000) }),
        create(SessionSchema, { createdAt: timestampFromMs(signedIn), current: true }),
      ],
      new Date(signedIn).toUTCString(),
    );
    expect(await loadRecentWindow(SERVER)).toEqual({ until: signedIn + RECENT_SIGN_IN_MS, offset: 0 });
    expect(authClient).toHaveBeenCalledWith(SERVER.origin, "session");
  });

  it("keeps how far the server's clock is from this phone's", async () => {
    // The phone runs 40 minutes fast.
    vi.setSystemTime(signedIn + minutes(40));
    answer(
      [create(SessionSchema, { createdAt: timestampFromMs(signedIn), current: true })],
      new Date(signedIn).toUTCString(),
    );
    expect(await loadRecentWindow(SERVER)).toEqual({
      until: signedIn + RECENT_SIGN_IN_MS,
      offset: -minutes(40),
    });
  });

  it("takes the clocks to agree without a Date header, or with one that doesn't parse", async () => {
    answer([create(SessionSchema, { createdAt: timestampFromMs(signedIn), current: true })]);
    expect((await loadRecentWindow(SERVER))?.offset).toBe(0);
    answer([create(SessionSchema, { createdAt: timestampFromMs(signedIn), current: true })], "not a date");
    expect((await loadRecentWindow(SERVER))?.offset).toBe(0);
  });

  it("ends at 0 when the server lists no current session", async () => {
    answer([create(SessionSchema, { createdAt: timestampFromMs(signedIn) })]);
    expect((await loadRecentWindow(SERVER))?.until).toBe(0);
  });

  it("is not had with no session kept here, without asking the server", async () => {
    token.mockResolvedValue(null);
    expect(await loadRecentWindow(SERVER)).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });

  it("is not had when the server doesn't answer", async () => {
    call.mockRejectedValue(new ConnectError("Network request failed", Code.Unknown));
    expect(await loadRecentWindow(SERVER)).toBeNull();
  });
});
