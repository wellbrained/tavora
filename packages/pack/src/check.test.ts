import { describe, expect, it } from "vitest";
import { loadRules, textPairs } from "./check.ts";

describe("textPairs", () => {
  it("finds en and de exports", () => {
    const pairs = textPairs({ en: { hi: "Hi" }, de: { hi: "Hallo" }, other: 1 });
    expect(pairs).toEqual([{ name: "en/de", en: { hi: "Hi" }, de: { hi: "Hallo" } }]);
  });

  it("finds an export holding both, as the create-module template's TEXTS", () => {
    expect(textPairs({ TEXTS: { en: { a: "A" }, de: { a: "A" } }, text: () => "" }).map((pair) => pair.name)).toEqual(["TEXTS"]);
  });

  it("skips records that aren't flat texts", () => {
    expect(textPairs({ en: { a: { nested: "A" } }, de: { a: { nested: "A" } } })).toEqual([]);
    expect(textPairs({ en: ["A"], de: ["A"] })).toEqual([]);
    expect(textPairs({})).toEqual([]);
  });
});

describe("loadRules", () => {
  it("loads the rules check that pnpm check:modules runs", async () => {
    const rules = await loadRules();
    expect(typeof rules.main).toBe("function");
    expect(rules.RULES_URL).toMatch(/^https:\/\/github\.com\/wellbrained\/tavora\/.+module-rules\.md$/);
  });
});
