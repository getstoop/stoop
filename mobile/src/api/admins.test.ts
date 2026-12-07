import { Code, ConnectError } from "@connectrpc/connect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadAdmins } from "./admins";
import { instanceClient } from "./clients";
import { loadMe } from "./me";
import { sessionToken } from "./servers";

vi.mock("./clients", () => ({ instanceClient: vi.fn() }));
vi.mock("./me", () => ({ loadMe: vi.fn() }));
vi.mock("./servers", () => ({ sessionToken: vi.fn() }));

const SERVER = { id: "aaaaaa", origin: "https://stoop.example", name: "Stoop" };
const OWNER = { userId: "u1", username: "ines", displayName: "Ines", avatarFileId: "", owner: true };
const ADMIN = { userId: "u2", username: "tomas", displayName: "", avatarFileId: "f1", owner: false };

const token = vi.mocked(sessionToken);
const me = vi.mocked(loadMe);
const listInstanceAdmins = vi.fn();

describe("loadAdmins", () => {
  beforeEach(() => {
    token.mockReset();
    token.mockResolvedValue("session");
    me.mockReset();
    me.mockResolvedValue({ id: "u2" } as never);
    listInstanceAdmins.mockReset();
    listInstanceAdmins.mockResolvedValue({ admins: [OWNER, ADMIN] });
    vi.mocked(instanceClient).mockReset();
    vi.mocked(instanceClient).mockReturnValue({ listInstanceAdmins } as never);
  });

  it("asks with that server's own session", async () => {
    await loadAdmins(SERVER);
    expect(token).toHaveBeenCalledWith(SERVER.id);
    expect(instanceClient).toHaveBeenCalledWith(SERVER.origin, "session");
    expect(me).toHaveBeenCalledWith(SERVER.origin, "session");
  });

  it("is ready with the admins as the server lists them, the reader and the session", async () => {
    expect(await loadAdmins(SERVER)).toEqual({
      state: "ready",
      token: "session",
      readerId: "u2",
      admins: [OWNER, ADMIN],
    });
  });

  it("is ready with nobody when the server lists none", async () => {
    listInstanceAdmins.mockResolvedValue({ admins: [] });
    expect(await loadAdmins(SERVER)).toMatchObject({ state: "ready", admins: [] });
  });

  it("has ended with no session kept here, without asking the server", async () => {
    token.mockResolvedValue(null);
    expect(await loadAdmins(SERVER)).toEqual({ state: "ended" });
    expect(listInstanceAdmins).not.toHaveBeenCalled();
    expect(me).not.toHaveBeenCalled();
  });

  it.each([
    ["the list", () => listInstanceAdmins.mockRejectedValue(new ConnectError("no", Code.Unauthenticated))],
    ["who is reading", () => me.mockRejectedValue(new ConnectError("no", Code.Unauthenticated))],
  ])("has ended when the server says the session is over, asked for %s", async (_, refuse) => {
    refuse();
    expect(await loadAdmins(SERVER)).toEqual({ state: "ended" });
  });

  it.each([
    ["another refusal", new ConnectError("no", Code.PermissionDenied)],
    ["a server without the call", new ConnectError("no", Code.Unimplemented)],
    ["an unreachable server", new ConnectError("down", Code.Unavailable)],
    ["anything else", new Error("boom")],
  ])("has failed on %s, which says nothing about the session", async (_, err) => {
    listInstanceAdmins.mockRejectedValue(err);
    expect(await loadAdmins(SERVER)).toEqual({ state: "failed" });
  });

  it("has failed when the server doesn't say who is reading", async () => {
    me.mockResolvedValue(undefined);
    expect(await loadAdmins(SERVER)).toEqual({ state: "failed" });
  });

  it("has failed when the keychain refuses the token", async () => {
    token.mockRejectedValue(new Error("locked"));
    expect(await loadAdmins(SERVER)).toEqual({ state: "failed" });
    expect(listInstanceAdmins).not.toHaveBeenCalled();
  });
});
