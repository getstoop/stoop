import { Code, ConnectError } from "@connectrpc/connect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { instanceClient } from "./clients";
import { loadContact } from "./contact";
import { sessionToken } from "./servers";

vi.mock("./clients", () => ({ instanceClient: vi.fn() }));
vi.mock("./servers", () => ({ sessionToken: vi.fn() }));

const SERVER = { id: "aaaaaa", origin: "https://stoop.example", name: "Stoop" };

const token = vi.mocked(sessionToken);
const getInstanceContact = vi.fn();

describe("loadContact", () => {
  beforeEach(() => {
    token.mockReset();
    token.mockResolvedValue("session");
    getInstanceContact.mockReset();
    vi.mocked(instanceClient).mockReset();
    vi.mocked(instanceClient).mockReturnValue({ getInstanceContact } as never);
  });

  it("asks with that server's own session", async () => {
    getInstanceContact.mockResolvedValue({ contact: "" });
    await loadContact(SERVER);
    expect(token).toHaveBeenCalledWith(SERVER.id);
    expect(instanceClient).toHaveBeenCalledWith(SERVER.origin, "session");
  });

  it("is ready with a link to open", async () => {
    getInstanceContact.mockResolvedValue({ contact: "https://forms.example/contact" });
    expect(await loadContact(SERVER)).toEqual({
      state: "ready",
      contact: { kind: "link", href: "https://forms.example/contact", text: "forms.example/contact" },
    });
  });

  it("is ready with an address to write to", async () => {
    getInstanceContact.mockResolvedValue({ contact: "admin@stoop.example" });
    expect(await loadContact(SERVER)).toEqual({
      state: "ready",
      contact: { kind: "email", href: "mailto:admin@stoop.example", text: "admin@stoop.example" },
    });
  });

  it("is ready with nothing when the server has no contact", async () => {
    getInstanceContact.mockResolvedValue({ contact: "" });
    expect(await loadContact(SERVER)).toEqual({ state: "ready", contact: null });
  });

  it("has ended with no session kept here, without asking the server", async () => {
    token.mockResolvedValue(null);
    expect(await loadContact(SERVER)).toEqual({ state: "ended" });
    expect(getInstanceContact).not.toHaveBeenCalled();
  });

  it("has ended when the server says the session is over", async () => {
    getInstanceContact.mockRejectedValue(new ConnectError("no", Code.Unauthenticated));
    expect(await loadContact(SERVER)).toEqual({ state: "ended" });
  });

  it.each([
    ["another refusal", new ConnectError("no", Code.PermissionDenied)],
    ["a server without the call", new ConnectError("no", Code.Unimplemented)],
    ["an unreachable server", new ConnectError("down", Code.Unavailable)],
    ["anything else", new Error("boom")],
  ])("has failed on %s, which says nothing about the session", async (_, err) => {
    getInstanceContact.mockRejectedValue(err);
    expect(await loadContact(SERVER)).toEqual({ state: "failed" });
  });

  it("has failed when the keychain refuses the token", async () => {
    token.mockRejectedValue(new Error("locked"));
    expect(await loadContact(SERVER)).toEqual({ state: "failed" });
    expect(getInstanceContact).not.toHaveBeenCalled();
  });
});
