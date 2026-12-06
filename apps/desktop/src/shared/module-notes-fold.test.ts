import { describe, expect, it } from "vitest";
import { foldNotes, isBehindTheScenes } from "./module-notes-fold";

const quiet = (version: string) => ({ version, notes: ["Small changes behind the scenes."] });
const real = (version: string) => ({ version, notes: ["Opens a little faster."] });

describe("behind-the-scenes patch notes", () => {
  it("knows an entry that says nothing else", () => {
    expect(isBehindTheScenes(quiet("1.0.1"))).toBe(true);
    expect(isBehindTheScenes({ version: "1.0.1", notes: ["Small changes behind the scenes"] })).toBe(true);
    expect(isBehindTheScenes({ version: "1.0.1", notes: ["Small changes behind the scenes.", "Fixes the search."] })).toBe(false);
    expect(isBehindTheScenes({ version: "1.0.1", notes: [] })).toBe(false);
  });

  it("folds each run into one line and keeps real notes as they are", () => {
    const lines = foldNotes([quiet("0.6.119"), quiet("0.6.118"), quiet("0.6.113"), real("0.6.112"), quiet("0.6.111"), real("0.6.109")]);
    expect(lines).toEqual([
      { kind: "quiet", newest: "0.6.119", oldest: "0.6.113", versions: ["0.6.119", "0.6.118", "0.6.113"] },
      { kind: "entry", entry: real("0.6.112") },
      { kind: "quiet", newest: "0.6.111", oldest: "0.6.111", versions: ["0.6.111"] },
      { kind: "entry", entry: real("0.6.109") },
    ]);
  });
});
