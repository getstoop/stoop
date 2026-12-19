import { create } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { ConnectError, Code } from "@connectrpc/connect";
import { RECENT_SIGN_IN_MS } from "@stoop/core/recentSignIn";
import { SessionSchema } from "@stoop/gen/stoop/auth/v1/auth_pb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { authClient } from "./clients";
import { sessionToken } from "./servers";
import { loadRecentSignInEnds } from "./sessions";

vi.mock("./clients", () => ({ authClient: vi.fn() }));
vi.mock("./servers", () => ({ sessionToken: vi.fn() }));

const SERVER = { id: "aaaaaa", origin: "https://stoop.example", name: "Stoop" };
const signedIn = 1_000_000_000;

const token = vi.mocked(sessionToken);
const call = vi.fn();

describe("loadRecentSignInEnds", () => {
  beforeEach(() => {
    token.mockReset();
    token.mockResolvedValue("session");
    call.mockReset();
    vi.mocked(authClient).mockReset();
    vi.mocked(authClient).mockReturnValue({ listSessions: call } as never);
  });

  it("is when the current session's window ends, asked with its token", async () => {
    call.mockResolvedValue({
      sessions: [
        create(SessionSchema, { createdAt: timestampFromMs(signedIn + 5000) }),
        create(SessionSchema, { createdAt: timestampFromMs(signedIn), current: true }),
      ],
    });
    expect(await loadRecentSignInEnds(SERVER)).toBe(signedIn + RECENT_SIGN_IN_MS);
    expect(authClient).toHaveBeenCalledWith(SERVER.origin, "session");
  });

  it("is 0 when the server lists no current session", async () => {
    call.mockResolvedValue({ sessions: [create(SessionSchema, { createdAt: timestampFromMs(signedIn) })] });
    expect(await loadRecentSignInEnds(SERVER)).toBe(0);
  });

  it("is not had with no session kept here, without asking the server", async () => {
    token.mockResolvedValue(null);
    expect(await loadRecentSignInEnds(SERVER)).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });

  it("is not had when the server doesn't answer", async () => {
    call.mockRejectedValue(new ConnectError("Network request failed", Code.Unknown));
    expect(await loadRecentSignInEnds(SERVER)).toBeNull();
  });
});
