import { describe, expect, it } from "vitest";
import { sessionKey, sessionLives } from "./sessionKey";

const SERVER = { id: "aaaaaa", origin: "https://a.example", name: "A", session: 2 };

describe("sessionKey", () => {
  it("changes with a new sign-in under the same ID", () => {
    expect(sessionKey({ ...SERVER, session: 3 })).not.toBe(sessionKey(SERVER));
  });

  it("differs between servers on the same session", () => {
    expect(sessionKey({ ...SERVER, id: "bbbbbb" })).not.toBe(sessionKey(SERVER));
  });

  it("stays when only the name changes", () => {
    expect(sessionKey({ ...SERVER, name: "Renamed" })).toBe(sessionKey(SERVER));
  });

  it("reads a server saved before sessions were counted as session 0", () => {
    const { session: _session, ...older } = SERVER;
    expect(sessionKey(older)).toBe(sessionKey({ ...SERVER, session: 0 }));
  });
});

describe("sessionLives", () => {
  const other = { ...SERVER, id: "bbbbbb" };

  it("is so while the server is saved on that session", () => {
    expect(sessionLives([other, { ...SERVER, name: "Renamed" }], SERVER)).toBe(true);
  });

  it("is not once the server was signed in to again", () => {
    expect(sessionLives([other, { ...SERVER, session: 3 }], SERVER)).toBe(false);
  });

  it("is not once the server was forgotten", () => {
    expect(sessionLives([other], SERVER)).toBe(false);
    expect(sessionLives([], SERVER)).toBe(false);
  });
});
