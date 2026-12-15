import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { makeArt } from "../scripts/make-art.mjs";

describe("the plugin's pictures", () => {
  it("are what Tavora's painter draws now (run scripts/make-art.mjs after a change)", async () => {
    const { files } = await makeArt();
    for (const [file, text] of Object.entries(files)) {
      expect(readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n"), file).toBe(text);
    }
  }, 30_000);
});
