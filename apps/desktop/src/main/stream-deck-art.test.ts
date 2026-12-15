import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { makeArt } from "../../scripts/stream-deck-art.mjs";

describe("the drawings on key pictures", () => {
  it("are what the flame and Lucide have now (run scripts/stream-deck-art.mjs after a change)", async () => {
    const file = readFileSync(new URL("./stream-deck-art.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    expect(file).toBe(await makeArt());
  });
});
