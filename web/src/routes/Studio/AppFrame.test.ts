import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { AppFrame } from "./AppFrame";

vi.mock("../../api/queries", () => ({
  useMembers: () => ({
    data: [{ username: "Ada", displayName: "Ada Lovelace" }],
  }),
}));

vi.mock("../../api/studio", () => ({
  useRoomClock: () => ({}),
  useStudioInventory: () => ({}),
}));

it("opens the sandbox on first render without putting generated code on the host page", () => {
  const markup = renderToStaticMarkup(
    createElement(AppFrame, {
      title: "Studio",
      app: {
        version: "v1",
        me: "Ada",
        people: ["Ada"],
        state: {},
        html: "<p>Generated content</p>",
        css: ".generated-style {}",
        js: "generatedScript()",
      },
      presence: ["Ada"],
      activate: () => {},
      play: async () => true,
    }),
  );
  expect(markup).toContain("<iframe");
  expect(markup).toContain('src="/studio-runtime.html"');
  expect(markup).toContain('sandbox="allow-scripts"');
  expect(markup.toLowerCase()).toContain('referrerpolicy="no-referrer"');
  expect(markup).not.toMatch(/generated|srcdoc|<button|Ada Lovelace/i);
});

it("does not connect a provider before a visible slot and viewer approval", () => {
  const markup = renderToStaticMarkup(
    createElement(AppFrame, {
      title: "Media",
      app: {
        version: "v1",
        me: "Ada",
        people: ["Ada"],
        state: {
          media: {
            source: "youtube:abcdefghijk",
            position: 1,
            startedAt: null,
          },
        },
        capabilities: ["timeline", "media", "youtube"],
        html: "<div data-stoop-media></div>",
        css: "",
        js: "",
      },
      presence: [],
      activate: () => {},
      play: async () => true,
    }),
  );
  expect(markup).toContain('sandbox="allow-scripts"');
  expect(markup).not.toContain("youtube");
  expect(markup.match(/<iframe/g)).toHaveLength(1);
});
