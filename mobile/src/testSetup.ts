import { vi } from "vitest";

// Run before every unit test file (web/vitest.config.ts). The app's
// User-Agent reads its version and platform from Expo and React Native,
// which do not load under Node, and every request carries it
// (api/fetch.ts), so tests get a fixed one. api/userAgent.test.ts
// unmocks it to check the real string.
vi.mock("./api/userAgent", () => ({ USER_AGENT: "Stoop-Mobile/test (ios)" }));
