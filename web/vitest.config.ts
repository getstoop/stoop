import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests cover the pure logic the browser suite should not have to
// reach: the Markdown parser, shortcodes, member grouping. None of it
// touches the DOM, so the node environment is enough and there is no
// jsdom dependency. See docs/agent-workflow.md → Tests.
//
// The phone app's pure logic is tested here too (mobile/ has no runner of
// its own): files that need no React Native, with the app's @stoop/*
// paths pointed at the same web folders its tsconfig maps them to. Every
// file compiles under web's tsconfig: the app's extends Expo's, which
// only the app's own tools can find. React resolves from web's install
// whatever imports it: mobile/ has none in CI's Web job, and the one
// RealtimeProvider's test renders with is web's react-dom, which needs its
// own react.
export default defineConfig({
  oxc: {
    tsconfig: fileURLToPath(new URL("./tsconfig.json", import.meta.url)),
  },
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@stoop/core": fileURLToPath(new URL("./src/core", import.meta.url)),
      "@stoop/gen": fileURLToPath(new URL("./src/gen", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "../mobile/src/**/*.test.ts"],
    // The app's User-Agent needs Expo and React Native (mobile/src/testSetup.ts).
    setupFiles: ["../mobile/src/testSetup.ts"],
  },
});
