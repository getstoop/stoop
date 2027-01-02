import { Code, ConnectError } from "@connectrpc/connect";
import { type Space, SpaceRole } from "@stoop/gen/stoop/chat/v1/space_pb";
import { describe, expect, it, vi } from "vitest";
import type { CreateOutcome } from "../../api/spaces";
import { createOnce } from "./createOnce";

const owned = (id: string) => ({ id, myRole: SpaceRole.OWNER }) as Space;
const before = [owned("books")];
const made = [...before, owned("garden")];

const answers = (outcome: CreateOutcome) => vi.fn(async () => outcome);
const lists = (spaces: Space[]) => vi.fn(async () => spaces);
const fails = (err: unknown) =>
  vi.fn(async (): Promise<Space[]> => {
    throw err;
  });
const offline = new Error("Network request failed");
const unreachable: CreateOutcome = { kind: "unreachable" };
const garden: CreateOutcome = { kind: "created", spaceId: "garden" };

describe("createOnce", () => {
  it("takes the server's answer without looking further", async () => {
    const load = lists(before);
    const refused: CreateOutcome = { kind: "refused", message: "no" };
    expect(await createOnce({ create: answers(garden), load, before, unsure: { current: false } })).toEqual(garden);
    expect(await createOnce({ create: answers(refused), load, before, unsure: { current: false } })).toEqual(refused);
    expect(load).not.toHaveBeenCalled();
  });

  it("finds the space a create made though its answer was lost", async () => {
    const unsure = { current: false };
    expect(await createOnce({ create: answers(unreachable), load: lists(made), before, unsure })).toEqual(garden);
  });

  it("looks again before the next create, for a space made since the last look", async () => {
    const unsure = { current: false };
    const create = answers(unreachable);
    expect(await createOnce({ create, load: lists(before), before, unsure })).toEqual(unreachable);
    expect(await createOnce({ create, load: lists(made), before, unsure })).toEqual(garden);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("looks before creating again when the list couldn't be loaded", async () => {
    const unsure = { current: false };
    const create = answers(unreachable);
    expect(await createOnce({ create, load: fails(offline), before, unsure })).toEqual(unreachable);
    // Still offline: nothing is sent.
    expect(await createOnce({ create, load: fails(offline), before, unsure })).toEqual(unreachable);
    expect(create).toHaveBeenCalledTimes(1);
    // Back online, and it had been made.
    expect(await createOnce({ create, load: lists(made), before, unsure })).toEqual(garden);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("creates after all when looking shows it wasn't made", async () => {
    const unsure = { current: true };
    const create = answers(garden);
    expect(await createOnce({ create, load: lists(before), before, unsure })).toEqual(garden);
    expect(create).toHaveBeenCalledTimes(1);
    expect(unsure.current).toBe(false);
  });

  it("says when the sign-in has ended while it looks", async () => {
    const ended = fails(new ConnectError("sign in again", Code.Unauthenticated));
    const create = answers(garden);
    expect(await createOnce({ create, load: ended, before, unsure: { current: true } })).toEqual({ kind: "ended" });
    expect(create).not.toHaveBeenCalled();
  });
});
