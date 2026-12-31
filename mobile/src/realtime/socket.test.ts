import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { GetMeResponseSchema } from "@stoop/gen/stoop/auth/v1/auth_pb";
import {
  ClientEventSchema,
  PingSchema,
  ReadySchema,
  type ServerEvent,
  ServerEventSchema,
} from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api/servers", () => ({ sessionToken: vi.fn() }));

class FakeSocket {
  static opened: FakeSocket[] = [];
  // Every dial is refused a moment later, as a server that is down or a 401 is.
  static refusing = false;
  onopen?: () => void;
  onmessage?: (event: { data: ArrayBuffer }) => void;
  onclose?: (event: { code?: number }) => void;
  bearer: string;
  constructor(_url: string, _protocols: null, options: { headers: Record<string, string> }) {
    this.bearer = options.headers.Authorization;
    FakeSocket.opened.push(this);
    if (FakeSocket.refusing) setTimeout(() => this.onclose?.({}), 0);
  }
  closes = 0;
  close() {
    this.closes += 1;
  }
  static OPEN = 1;
  readyState = 0;
  sent: Uint8Array[] = [];
  send(frame: Uint8Array) {
    this.sent.push(frame);
  }
}
vi.stubGlobal("WebSocket", FakeSocket);
const { openRealtime, SILENT_FOR_MS, WATCH_EVERY_MS } = await import("./socket");
const { noteEmailReleased, onEmailHeld } = await import("../api/emailHeld");

// Lets the token's read finish and any backoff run out.
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

// The check is a real GetMe, through the real client: what is faked is what
// the server answers, so what counts as ended is decided where it will be.
const server = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", server);
const offline = () => Promise.reject(new TypeError("Network request failed"));
const refused = () =>
  Promise.resolve(
    new Response(JSON.stringify({ code: "unauthenticated", message: "authentication required" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    }),
  );
const unavailable = () =>
  Promise.resolve(
    new Response(JSON.stringify({ code: "unavailable", message: "can't check your sign-in" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    }),
  );
// A proxy in front of a server that is down: not an answer from the server.
const gatewayError = (status: number) => () => Promise.resolve(new Response("<html>Bad gateway</html>", { status }));
const hangs = (_input: RequestInfo | URL, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  });
const proxy401 = (body: string, headers?: Record<string, string>) => () =>
  Promise.resolve(new Response(body, { status: 401, headers }));
const heldForEmail = () =>
  Promise.resolve(
    new Response(toBinary(GetMeResponseSchema, create(GetMeResponseSchema, { emailRequired: true })), {
      status: 200,
      headers: { "Content-Type": "application/proto" },
    }),
  );
const CHECK_PATH = "/stoop.auth.v1.AuthService/GetMe";
const heard = (onEvent: ReturnType<typeof vi.fn>) => onEvent.mock.calls.map(([event]) => event.payload.case);
const frame = (event: ServerEvent) => ({ data: toBinary(ServerEventSchema, event).slice().buffer });
const ping = () => frame(create(ServerEventSchema, { payload: { case: "ping", value: create(PingSchema) } }));
const ready = () => frame(create(ServerEventSchema, { payload: { case: "ready", value: create(ReadySchema) } }));

describe("openRealtime", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.opened = [];
    FakeSocket.refusing = false;
    server.mockReset();
    server.mockImplementation(offline);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reopens after a drop, on what the keychain holds by then", async () => {
    const token = vi.fn().mockResolvedValueOnce("first").mockResolvedValue("second");
    const onClose = vi.fn();
    const socket = openRealtime("https://a.example", token, () => {}, onClose);
    await wait(0);
    FakeSocket.opened[0].onclose?.({ code: 1006 });
    expect(onClose).toHaveBeenCalledTimes(1);
    await wait(1000);
    expect(FakeSocket.opened.map((open) => open.bearer)).toEqual(["Bearer first", "Bearer second"]);
    socket.close();
  });

  // The session is over, and a new sign-in replaces this socket: nothing
  // here reads the keychain, so it can't pick up a token ahead of the list.
  it("stops once the server says the session has ended", async () => {
    const token = vi.fn().mockResolvedValue("first");
    const onClose = vi.fn();
    const onEvent = vi.fn();
    const socket = openRealtime("https://a.example", token, onEvent, onClose);
    await wait(0);
    FakeSocket.opened[0].onclose?.({ code: 4001 });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(heard(onEvent)).toEqual(["credentialRevoked"]);
    token.mockResolvedValue("second");
    await wait(60_000);
    expect(token).toHaveBeenCalledTimes(1);
    expect(FakeSocket.opened).toHaveLength(1);
    expect(server).not.toHaveBeenCalled();
    socket.close();
  });

  describe("an account held for an email address", () => {
    it("stops dialing on a 4002, says so, and dials again once let go", async () => {
      const held = vi.fn();
      const stopListening = onEmailHeld("https://a.example", held);
      const onEvent = vi.fn();
      const socket = openRealtime("https://a.example", () => Promise.resolve("first"), onEvent, () => {});
      await wait(0);
      FakeSocket.opened[0].onopen?.();
      FakeSocket.opened[0].onclose?.({ code: 4002 });
      expect(held).toHaveBeenCalledTimes(1);
      await wait(10 * 60_000);
      expect(FakeSocket.opened).toHaveLength(1);
      expect(onEvent).not.toHaveBeenCalled();
      noteEmailReleased("https://a.example");
      await wait(0);
      expect(FakeSocket.opened).toHaveLength(2);
      stopListening();
      socket.close();
    });

    it("finds a refused first dial held, and waits", async () => {
      FakeSocket.refusing = true;
      server.mockImplementation(heldForEmail);
      const held = vi.fn();
      const stopListening = onEmailHeld("https://a.example", held);
      const socket = openRealtime("https://a.example", () => Promise.resolve("first"), () => {}, () => {});
      await wait(60_000);
      expect(held).toHaveBeenCalledTimes(1);
      // The first dial, and perhaps one more begun before the answer.
      expect(FakeSocket.opened.length).toBeLessThanOrEqual(2);
      expect(server).toHaveBeenCalledTimes(1);
      stopListening();
      socket.close();
    });

    it("gives up a redial already under way when a slow check finds it held", async () => {
      FakeSocket.refusing = true;
      let answer: (response: Response) => void = () => {};
      server.mockImplementation(() => new Promise<Response>((resolve) => (answer = resolve)));
      const socket = openRealtime("https://a.example", () => Promise.resolve("first"), () => {}, () => {});
      await wait(0);
      // The first dial was refused and the check is out; the backoff's
      // redial starts and hangs.
      FakeSocket.refusing = false;
      await wait(1000);
      expect(FakeSocket.opened).toHaveLength(2);
      answer(await heldForEmail());
      await wait(0);
      expect(FakeSocket.opened[1].closes).toBe(1);
      noteEmailReleased("https://a.example");
      await wait(0);
      expect(FakeSocket.opened).toHaveLength(3);
      // The hung dial opening late is nobody's.
      FakeSocket.opened[1].onopen?.();
      // The first was refused; of the other two only the newest is open.
      expect(FakeSocket.opened.slice(1).filter((open) => open.closes === 0)).toHaveLength(1);
      socket.close();
      expect(FakeSocket.opened[2].closes).toBe(1);
    });

    it("waits no more once closed", async () => {
      const socket = openRealtime("https://a.example", () => Promise.resolve("first"), () => {}, () => {});
      await wait(0);
      FakeSocket.opened[0].onclose?.({ code: 4002 });
      socket.close();
      noteEmailReleased("https://a.example");
      await wait(60_000);
      expect(FakeSocket.opened).toHaveLength(1);
    });
  });

  describe("a dial that never opened", () => {
    it("stops and says so once the server answers Unauthenticated", async () => {
      FakeSocket.refusing = true;
      server.mockImplementation(refused);
      const onEvent = vi.fn();
      const socket = openRealtime("https://a.example", () => Promise.resolve("first"), onEvent, () => {});
      await wait(60_000);
      expect(heard(onEvent)).toEqual(["credentialRevoked"]);
      expect(FakeSocket.opened).toHaveLength(1);
      expect(server).toHaveBeenCalledTimes(1);
      const [url, init] = server.mock.calls[0];
      expect(String(url)).toBe(`https://a.example${CHECK_PATH}`);
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer first");
      socket.close();
    });

    it.each([
      ["a network failure", offline],
      ["Unavailable", unavailable],
      ["a 500", gatewayError(500)],
      ["a 502", gatewayError(502)],
      ["a 503", gatewayError(503)],
      ["a 504", gatewayError(504)],
      ["a timeout", hangs],
      ["an HTML 401", proxy401("<html>Sign in</html>", { "Content-Type": "text/html" })],
      ["a 401 with no content type", proxy401("")],
      ["a JSON 401 with an empty body", proxy401("", { "Content-Type": "application/json" })],
      ["a JSON 401 of another shape", proxy401('{"error":"nope"}', { "Content-Type": "application/json" })],
      ["a Connect 401 with no message", proxy401('{"code":"unauthenticated"}', { "Content-Type": "application/json" })],
    ])("keeps retrying on its usual backoff on %s", async (_answer, answer) => {
      FakeSocket.refusing = true;
      server.mockImplementation(answer);
      const onEvent = vi.fn();
      const socket = openRealtime("https://a.example", () => Promise.resolve("first"), onEvent, () => {});
      // At 0, 1, 3, 7, 15, 30, 45 and 60 s.
      await wait(61_000);
      expect(FakeSocket.opened).toHaveLength(8);
      expect(onEvent).not.toHaveBeenCalled();
      socket.close();
    });

    it("keeps retrying when the check says the session is fine", async () => {
      FakeSocket.refusing = true;
      server.mockImplementation(() =>
        Promise.resolve(new Response(new Uint8Array(), { status: 200, headers: { "Content-Type": "application/proto" } })),
      );
      const onEvent = vi.fn();
      const socket = openRealtime("https://a.example", () => Promise.resolve("first"), onEvent, () => {});
      await wait(61_000);
      expect(FakeSocket.opened).toHaveLength(8);
      expect(onEvent).not.toHaveBeenCalled();
      socket.close();
    });

    it("adds little to an hour's outage", async () => {
      FakeSocket.refusing = true;
      const socket = openRealtime("https://a.example", () => Promise.resolve("first"), () => {}, () => {});
      await wait(60 * 60_000);
      // About four dials a minute, a check at once and every five minutes.
      expect(FakeSocket.opened.length).toBeGreaterThan(235);
      expect(server).toHaveBeenCalledTimes(12);
      socket.close();
    });

    it("asks nothing when a restart is over before the wait after a drop", async () => {
      const socket = openRealtime("https://a.example", () => Promise.resolve("first"), () => {}, () => {});
      await wait(0);
      FakeSocket.opened[0].onopen?.();
      FakeSocket.opened[0].onclose?.({ code: 1006 });
      FakeSocket.refusing = true;
      await wait(25_000);
      expect(FakeSocket.opened.length).toBeGreaterThan(3);
      expect(server).not.toHaveBeenCalled();
      socket.close();
    });

    it("finds a session that ended during an outage", async () => {
      FakeSocket.refusing = true;
      const onEvent = vi.fn();
      const socket = openRealtime("https://a.example", () => Promise.resolve("first"), onEvent, () => {});
      await wait(60_000);
      expect(onEvent).not.toHaveBeenCalled();
      server.mockImplementation(refused);
      await wait(5 * 60_000);
      expect(heard(onEvent)).toEqual(["credentialRevoked"]);
      const dials = FakeSocket.opened.length;
      await wait(60_000);
      expect(FakeSocket.opened).toHaveLength(dials);
      socket.close();
    });

    it("ignores a check that answers after a socket has opened, which stays open", async () => {
      let answer: (response: Response) => void = () => {};
      server.mockImplementation(
        () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      );
      const onEvent = vi.fn();
      const onClose = vi.fn();
      const socket = openRealtime("https://a.example", () => Promise.resolve("first"), onEvent, onClose);
      await wait(0);
      FakeSocket.opened[0].onclose?.({});
      await wait(1000);
      FakeSocket.opened[1].onopen?.();
      answer((await refused()) as Response);
      await wait(0);
      expect(onEvent).not.toHaveBeenCalled();
      expect(FakeSocket.opened[1].closes).toBe(0);
      expect(onClose).toHaveBeenCalledTimes(1);
      socket.close();
    });

    it("says nothing when closed while the check is out", async () => {
      let answer: (response: Response) => void = () => {};
      server.mockImplementation(() =>
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      const onEvent = vi.fn();
      const socket = openRealtime("https://a.example", () => Promise.resolve("first"), onEvent, () => {});
      await wait(0);
      FakeSocket.opened[0].onclose?.({});
      socket.close();
      answer((await refused()) as Response);
      await wait(60_000);
      expect(onEvent).not.toHaveBeenCalled();
      expect(FakeSocket.opened).toHaveLength(1);
    });
  });

  describe("a socket gone silent", () => {
    // Dialled and opened.
    const opened = async (onEvent = vi.fn(), onClose = vi.fn(), onOpen = vi.fn()) => {
      const socket = openRealtime("https://a.example", () => Promise.resolve("first"), onEvent, onClose, onOpen);
      await wait(0);
      FakeSocket.opened[0].onopen?.();
      return socket;
    };

    it("is given up once, and dialled again at once, when nothing comes after it opens", async () => {
      const onEvent = vi.fn();
      const onClose = vi.fn();
      const socket = await opened(onEvent, onClose);
      await wait(SILENT_FOR_MS - WATCH_EVERY_MS);
      expect(FakeSocket.opened).toHaveLength(1);
      expect(onClose).not.toHaveBeenCalled();
      await wait(WATCH_EVERY_MS);
      expect(FakeSocket.opened).toHaveLength(2);
      const [old, fresh] = FakeSocket.opened;
      expect(old.closes).toBe(1);
      expect(old.onclose).toBeNull();
      expect(onClose).toHaveBeenCalledTimes(1);
      // The new socket is watched from its own open, not before.
      await wait(10 * SILENT_FOR_MS);
      expect(FakeSocket.opened).toHaveLength(2);
      expect(fresh.closes).toBe(0);
      fresh.onopen?.();
      await wait(SILENT_FOR_MS);
      expect(FakeSocket.opened).toHaveLength(3);
      expect(fresh.closes).toBe(1);
      expect(onClose).toHaveBeenCalledTimes(2);
      expect(onEvent).not.toHaveBeenCalled();
      socket.close();
    });

    it("hears the new socket's Ready, which is what has a call say where it is again", async () => {
      const onEvent = vi.fn();
      const onOpen = vi.fn();
      const socket = await opened(onEvent, vi.fn(), onOpen);
      await wait(SILENT_FOR_MS);
      const fresh = FakeSocket.opened[1];
      fresh.readyState = FakeSocket.OPEN;
      fresh.onopen?.();
      fresh.onmessage?.(ready());
      expect(onOpen).toHaveBeenCalledTimes(2);
      expect(heard(onEvent)).toEqual(["ready"]);
      socket.send({ payload: { case: "voiceState", value: { channelId: "porch" } } });
      expect(fresh.sent).toHaveLength(1);
      socket.close();
    });

    it("is kept while any frame comes", async () => {
      const onEvent = vi.fn();
      const socket = await opened(onEvent);
      for (let i = 0; i < 20; i++) {
        await wait(SILENT_FOR_MS - WATCH_EVERY_MS);
        FakeSocket.opened[0].onmessage?.(i % 2 ? ping() : ready());
      }
      expect(FakeSocket.opened).toHaveLength(1);
      expect(heard(onEvent)).toHaveLength(10);
      socket.close();
    });

    it("is not watched while it has not opened", async () => {
      const socket = openRealtime("https://a.example", () => Promise.resolve("first"), () => {}, () => {});
      await wait(10 * SILENT_FOR_MS);
      expect(FakeSocket.opened).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
      socket.close();
    });

    it("is given up at the next look after the clock jumps, as on waking from sleep", async () => {
      const socket = await opened();
      // Suspended: the clock moves on and no timer runs meanwhile.
      vi.setSystemTime(Date.now() + 10 * 60_000);
      expect(FakeSocket.opened).toHaveLength(1);
      await wait(WATCH_EVERY_MS);
      expect(FakeSocket.opened).toHaveLength(2);
      socket.close();
    });

    it("can't be heard from once given up, nor disturb the new socket", async () => {
      const onEvent = vi.fn();
      const onClose = vi.fn();
      const socket = await opened(onEvent, onClose);
      await wait(SILENT_FOR_MS);
      const [old, fresh] = FakeSocket.opened;
      old.onclose?.({ code: 1006 });
      old.onmessage?.(ready());
      old.onopen?.();
      await wait(60_000);
      expect(FakeSocket.opened).toHaveLength(2);
      expect(fresh.closes).toBe(0);
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onEvent).not.toHaveBeenCalled();
      socket.close();
      expect(fresh.closes).toBe(1);
    });

    it("stops being watched on close(), on a drop and while held for an email address", async () => {
      const closing = await opened();
      closing.close();
      expect(vi.getTimerCount()).toBe(0);
      // A dial that opens late, once closed, starts nothing either.
      FakeSocket.opened[0].onopen?.();
      expect(vi.getTimerCount()).toBe(0);

      FakeSocket.opened = [];
      const dropping = await opened();
      FakeSocket.opened[0].onclose?.({ code: 1006 });
      // Only the backoff before the next dial.
      expect(vi.getTimerCount()).toBe(1);
      dropping.close();

      FakeSocket.opened = [];
      const holding = await opened();
      FakeSocket.opened[0].onclose?.({ code: 4002 });
      expect(vi.getTimerCount()).toBe(0);
      holding.close();
    });

    it("keeps the ping to itself", async () => {
      const onEvent = vi.fn();
      const socket = await opened(onEvent);
      FakeSocket.opened[0].onmessage?.(ping());
      expect(onEvent).not.toHaveBeenCalled();
      socket.close();
    });
  });

  it("says nothing and tries nothing once closed", async () => {
    const onEvent = vi.fn();
    const onClose = vi.fn();
    const socket = openRealtime("https://a.example", () => Promise.resolve("first"), onEvent, onClose);
    await wait(0);
    socket.close();
    FakeSocket.opened[0].onmessage?.({ data: new ArrayBuffer(0) });
    FakeSocket.opened[0].onclose?.({ code: 1000 });
    await wait(60_000);
    expect(onEvent).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(FakeSocket.opened).toHaveLength(1);
  });

  it("sends a client event only while the socket is open", async () => {
    const socket = openRealtime("https://a.example", () => Promise.resolve("first"), () => {}, () => {});
    const voiceState = { payload: { case: "voiceState", value: { channelId: "porch", muted: true } } } as const;
    socket.send(voiceState);
    await wait(0);
    const dialled = FakeSocket.opened[0];
    socket.send(voiceState);
    expect(dialled.sent).toHaveLength(0);
    dialled.readyState = FakeSocket.OPEN;
    socket.send(voiceState);
    expect(dialled.sent).toHaveLength(1);
    const said = fromBinary(ClientEventSchema, dialled.sent[0]);
    expect(said.payload).toMatchObject({ case: "voiceState", value: { channelId: "porch", muted: true } });
    socket.close();
    socket.send(voiceState);
    expect(dialled.sent).toHaveLength(1);
  });

  it("says each time a socket opens, and not once closed", async () => {
    const onOpen = vi.fn();
    const socket = openRealtime("https://a.example", () => Promise.resolve("first"), () => {}, () => {}, onOpen);
    await wait(0);
    FakeSocket.opened[0].onopen?.();
    expect(onOpen).toHaveBeenCalledTimes(1);
    FakeSocket.opened[0].onclose?.({ code: 1006 });
    await wait(1000);
    FakeSocket.opened[1].onopen?.();
    expect(onOpen).toHaveBeenCalledTimes(2);
    socket.close();
    FakeSocket.opened[1].onopen?.();
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  describe("a token that can't be read", () => {
    const locked = () => Promise.reject(new Error("User interaction is not allowed."));

    it("is read again after each backoff, and dials once the keychain gives it up", async () => {
      const token = vi.fn().mockImplementationOnce(locked).mockImplementationOnce(locked).mockResolvedValue("first");
      const onEvent = vi.fn();
      const socket = openRealtime("https://a.example", token, onEvent, () => {});
      await wait(0);
      expect(FakeSocket.opened).toHaveLength(0);
      await wait(999);
      expect(token).toHaveBeenCalledTimes(1);
      await wait(1);
      expect(token).toHaveBeenCalledTimes(2);
      expect(FakeSocket.opened).toHaveLength(0);
      await wait(2000);
      expect(FakeSocket.opened.map((s) => s.bearer)).toEqual(["Bearer first"]);
      expect(onEvent).not.toHaveBeenCalled();
      socket.close();
    });

    it("is read again after a drop too, the dials back at the shortest wait once one opens", async () => {
      const token = vi.fn().mockResolvedValue("first");
      const socket = openRealtime("https://a.example", token, () => {}, () => {});
      await wait(0);
      FakeSocket.opened[0].onopen?.();
      token.mockImplementationOnce(locked).mockImplementationOnce(locked);
      FakeSocket.opened[0].onclose?.({ code: 1006 });
      await wait(1000 + 2000);
      expect(FakeSocket.opened).toHaveLength(1);
      await wait(4000);
      expect(FakeSocket.opened).toHaveLength(2);
      FakeSocket.opened[1].onopen?.();
      FakeSocket.opened[1].onclose?.({ code: 1006 });
      await wait(1000);
      expect(FakeSocket.opened).toHaveLength(3);
      socket.close();
    });

    it("is not read again once closed", async () => {
      const token = vi.fn().mockImplementation(locked);
      const socket = openRealtime("https://a.example", token, () => {}, () => {});
      await wait(0);
      socket.close();
      await wait(60_000);
      expect(token).toHaveBeenCalledTimes(1);
    });

    it("is not read again when closed while the read is still under way", async () => {
      const token = vi.fn().mockImplementation(locked);
      const socket = openRealtime("https://a.example", token, () => {}, () => {});
      socket.close();
      await wait(60_000);
      expect(token).toHaveBeenCalledTimes(1);
    });
  });

  it("stops, with nothing dialled or read again, when no session is kept", async () => {
    const token = vi.fn().mockResolvedValue(null);
    const onEvent = vi.fn();
    const onClose = vi.fn();
    openRealtime("https://a.example", token, onEvent, onClose);
    await wait(60_000);
    expect(token).toHaveBeenCalledTimes(1);
    expect(FakeSocket.opened).toHaveLength(0);
    expect(onEvent).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("dials nothing when closed while the token is still being read", async () => {
    const socket = openRealtime("https://a.example", () => Promise.resolve("first"), () => {}, () => {});
    socket.close();
    await wait(0);
    expect(FakeSocket.opened).toHaveLength(0);
  });
});
