import { create } from "@bufbuild/protobuf";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { GetInstanceStatusResponseSchema } from "../gen/stoop/instance/v1/instance_pb";
import {
  INSTANCE_STATUS_KEY,
  keepUnchangedStatus,
  refreshInstanceStatus,
} from "./instanceStatus";

const status = (instanceDescription: string) =>
  create(GetInstanceStatusResponseSchema, {
    instanceName: "Maple Street",
    instanceDescription,
  });

describe("keepUnchangedStatus", () => {
  it("keeps the object held when the answer says the same", () => {
    const held = status("Chat for the block.");
    expect(keepUnchangedStatus(held, status("Chat for the block."))).toBe(held);
  });

  it("takes an answer that differs, or the first one", () => {
    const next = status("Tool library.");
    expect(keepUnchangedStatus(status("Chat for the block."), next)).toBe(next);
    expect(keepUnchangedStatus(undefined, next)).toBe(next);
  });
});

describe("refreshInstanceStatus", () => {
  it("writes a changed answer in", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(INSTANCE_STATUS_KEY, status(""));
    await refreshInstanceStatus(queryClient, async () => status("New."));
    expect(
      queryClient.getQueryData<{ instanceDescription: string }>(
        INSTANCE_STATUS_KEY,
      )?.instanceDescription,
    ).toBe("New.");
  });

  it("keeps the reference when the answer is identical", async () => {
    const queryClient = new QueryClient();
    const held = status("Chat for the block.");
    queryClient.setQueryData(INSTANCE_STATUS_KEY, held);
    await refreshInstanceStatus(queryClient, async () =>
      status("Chat for the block."),
    );
    expect(queryClient.getQueryData(INSTANCE_STATUS_KEY)).toBe(held);
  });

  it("leaves the query as it was when the read fails", async () => {
    const queryClient = new QueryClient();
    const held = status("Chat for the block.");
    queryClient.setQueryData(INSTANCE_STATUS_KEY, held);
    await refreshInstanceStatus(queryClient, async () => {
      throw new Error("offline");
    });
    const state = queryClient.getQueryState(INSTANCE_STATUS_KEY);
    expect(state?.status).toBe("success");
    expect(state?.error).toBeNull();
    expect(state?.data).toBe(held);
  });

  it("reads again when asked while one is under way", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(INSTANCE_STATUS_KEY, status("Old."));
    const answers = [status("Old."), status("New.")];
    let reads = 0;
    let release = () => {};
    const read = async () => {
      const answer = answers[reads++];
      if (reads === 1) {
        await new Promise<void>((go) => {
          release = go;
        });
      }
      return answer;
    };
    // The first read left before the change; the second is asked for
    // after it, and the first lands before the second has been made.
    const first = refreshInstanceStatus(queryClient, read);
    const second = refreshInstanceStatus(queryClient, read);
    release();
    await Promise.all([first, second]);
    expect(reads).toBe(2);
    expect(
      queryClient.getQueryData<{ instanceDescription: string }>(
        INSTANCE_STATUS_KEY,
      )?.instanceDescription,
    ).toBe("New.");
  });

  it("drops an answer older than what the query holds", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(INSTANCE_STATUS_KEY, status("Old."));
    await refreshInstanceStatus(queryClient, async () => {
      queryClient.setQueryData(
        INSTANCE_STATUS_KEY,
        status("Saved meanwhile."),
        {
          updatedAt: Date.now() + 1000,
        },
      );
      return status("Old.");
    });
    expect(
      queryClient.getQueryData<{ instanceDescription: string }>(
        INSTANCE_STATUS_KEY,
      )?.instanceDescription,
    ).toBe("Saved meanwhile.");
  });
});
