import { describe, expect, it } from "vitest";
import { linkedMessageCards } from "./linkedMessages";
import { serverOrigins } from "./shareLinks";

describe("linkedMessageCards", () => {
  const origins = serverOrigins(
    "http://localhost:8091",
    "https://chat.example.org/",
  );
  const first = "http://localhost:8091/s/spc/c/chn?m=one";
  const firstAgain = "https://chat.example.org/s/spc/c/chn?m=one";
  const second = "http://localhost:8091/s/spc/c/chn?m=two";
  const ids = (content: string, dismissed: string[] = []) =>
    linkedMessageCards(content, origins, dismissed).map((card) => [
      card.target.messageId,
      card.hrefs,
    ]);

  it("gives one card per message, with every link to it", () => {
    expect(ids(`${first} https://example.com ${second} ${firstAgain}`)).toEqual(
      [
        ["one", [first, firstAgain]],
        ["two", [second]],
      ],
    );
  });

  it("leaves out a message any of whose links was dismissed", () => {
    expect(ids(`${first} ${second} ${firstAgain}`, [firstAgain])).toEqual([
      ["two", [second]],
    ]);
  });

  it("stops at three, and a dismissed one isn't replaced", () => {
    const link = (id: string) => `http://localhost:8091/s/spc/c/chn?m=${id}`;
    const content = ["a", "b", "c", "d"].map(link).join(" ");
    expect(ids(content).map(([id]) => id)).toEqual(["a", "b", "c"]);
    expect(ids(content, [link("b")]).map(([id]) => id)).toEqual(["a", "c"]);
  });
});
