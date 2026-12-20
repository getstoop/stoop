import { describe, expect, it, vi } from "vitest";

// Every other test gets a fixed User-Agent (testSetup.ts); this one
// builds the real string from the version Expo reports and the platform.
vi.unmock("./userAgent");
vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("expo-constants", () => ({ default: { expoConfig: { version: "1.4.2" } } }));

describe("USER_AGENT", () => {
  it("names the app, its version and the platform", async () => {
    const { USER_AGENT } = await import("./userAgent");
    expect(USER_AGENT).toBe("Stoop-Mobile/1.4.2 (android)");
  });
});
