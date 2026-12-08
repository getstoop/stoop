import { Code } from "@connectrpc/connect";
import { expect, it } from "vitest";
import {
  REFUSAL_NOT_FOUND,
  REFUSAL_RESOURCE_EXHAUSTED,
} from "../core/userReports";

// core cannot import the Connect library, so it holds these two codes
// by value; this pins them to the library's.
it("core's refusal codes are Connect's", () => {
  expect(REFUSAL_NOT_FOUND).toBe(Code.NotFound);
  expect(REFUSAL_RESOURCE_EXHAUSTED).toBe(Code.ResourceExhausted);
});
