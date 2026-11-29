import { describe, expect, it } from "vitest";
import { screenRefusal } from "./screenRefusal";

// A DOMException as the browser throws it: an Error with a name.
const refused = (name: string, message: string) =>
  Object.assign(new Error(message), { name });

describe("screenRefusal", () => {
  it("takes Chrome's dismissed picker for a dismissal", () => {
    expect(screenRefusal(refused("NotAllowedError", "Permission denied"))).toBe(
      "dismissed",
    );
  });

  it("tells Chrome's system-level refusal apart by its message", () => {
    expect(
      screenRefusal(refused("NotAllowedError", "Permission denied by system")),
    ).toBe("system");
  });

  it("takes a refusal it cannot tell apart for a dismissal", () => {
    expect(screenRefusal(refused("NotAllowedError", ""))).toBe("dismissed");
    expect(
      screenRefusal(
        refused(
          "NotAllowedError",
          "The request is not allowed by the user agent or the platform in the current context.",
        ),
      ),
    ).toBe("dismissed");
  });

  it("leaves every other failure to be shown as it is", () => {
    expect(
      screenRefusal(refused("NotReadableError", "Could not start source")),
    ).toBe("other");
    expect(screenRefusal(refused("AbortError", "system"))).toBe("other");
    expect(screenRefusal("Permission denied by system")).toBe("other");
  });
});
