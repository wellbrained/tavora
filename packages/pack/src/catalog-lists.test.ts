import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { catalogListChanges, catalogPublicKey, fileRulesOf, isNewerCatalogList, nextCatalogList, readCatalogList, ruleEntries, ruleEntriesProblem, signCatalogList, type BlockList } from "./index.ts";

const catalogue = generateKeyPairSync("ed25519").privateKey;
const publicKey = catalogPublicKey(catalogue);
const hash = (c: string) => c.repeat(64);
const blocks = (sequence: number, issued = "2026-10-18T12:00:00Z"): BlockList => ({ kind: "blocks", sequence, issued, blocked: [{ sha256: hash("a"), reason: "Sends your files away." }] });

describe("catalog lists", () => {
  it("reads back a list it signed, only as its own kind", () => {
    const text = signCatalogList(blocks(1), catalogue);
    expect(readCatalogList("blocks", text, publicKey)).toEqual(blocks(1));
    expect(readCatalogList("revocations", text, publicKey)).toBeNull();
  });

  it("ignores a list signed by another key, or changed after signing (C2)", () => {
    const other = generateKeyPairSync("ed25519").privateKey;
    expect(readCatalogList("blocks", signCatalogList(blocks(1), other), publicKey)).toBeNull();
    const file = JSON.parse(signCatalogList(blocks(1), catalogue)) as { payload: string };
    file.payload = file.payload.replace(hash("a"), hash("b"));
    expect(readCatalogList("blocks", JSON.stringify(file), publicKey)).toBeNull();
    expect(readCatalogList("blocks", "not json", publicKey)).toBeNull();
    expect(readCatalogList("blocks", signCatalogList(blocks(1), catalogue), "")).toBeNull();
  });

  it("refuses to sign entries that are not in the format", () => {
    expect(() => nextCatalogList("blocks", [{ sha256: "abc", reason: "x" }], null, new Date())).toThrow(/not a valid blocks list/);
    expect(() => nextCatalogList("blocks", [{ sha256: hash("a"), reason: "line\nbreak" }], null, new Date())).toThrow();
    expect(() => nextCatalogList("successions", [{ old: "0".repeat(32), new: "0".repeat(32), account: "a" }], null, new Date())).toThrow();
    expect(() => nextCatalogList("revocations", [{ fingerprint: "0".repeat(32), revoked: "yesterday", allow: [] }], null, new Date())).toThrow();
  });

  it("numbers each list after the one before it and never goes back in time", () => {
    const first = nextCatalogList("blocks", [], null, new Date("2026-10-18T12:00:00.123Z"));
    expect(first).toEqual({ kind: "blocks", sequence: 1, issued: "2026-10-18T12:00:00Z", blocked: [] });
    const second = nextCatalogList("blocks", [], first, new Date("2026-10-19T00:00:00Z"));
    expect(second.sequence).toBe(2);
    expect(() => nextCatalogList("blocks", [], second, new Date("2026-10-18T00:00:00Z"))).toThrow(/clock/);
  });

  it("takes only a list with a higher sequence that was not issued earlier", () => {
    expect(isNewerCatalogList(blocks(2), blocks(1))).toBe(true);
    expect(isNewerCatalogList(blocks(1), blocks(2))).toBe(false);
    expect(isNewerCatalogList(blocks(2), blocks(2))).toBe(false);
    expect(isNewerCatalogList(blocks(3, "2026-01-01T00:00:00Z"), blocks(2))).toBe(false);
    expect(isNewerCatalogList(blocks(1), null)).toBe(true);
  });

  it("lists what the next list adds, drops and changes, by each entry's id", () => {
    const b = { sha256: hash("b"), reason: "Dummy B." };
    const next: BlockList = { ...blocks(2), blocked: [b, { sha256: hash("c"), reason: "Dummy C." }] };
    const previous: BlockList = { ...blocks(1), blocked: [{ sha256: hash("a"), reason: "Sends your files away." }, { ...b, reason: "Older words." }] };
    expect(catalogListChanges("blocks", previous, next)).toEqual([
      { change: "changed", id: hash("b"), before: [{ ...b, reason: "Older words." }], after: [b] },
      { change: "added", id: hash("c"), before: [], after: [{ sha256: hash("c"), reason: "Dummy C." }] },
      { change: "removed", id: hash("a"), before: [{ sha256: hash("a"), reason: "Sends your files away." }], after: [] },
    ]);
    expect(catalogListChanges("blocks", next, { ...next, sequence: 3, blocked: [...next.blocked].reverse() })).toEqual([]);
    expect(catalogListChanges("blocks", null, blocks(1)).map((change) => change.change)).toEqual(["added"]);
    const succession = { old: "1".repeat(32), new: "2".repeat(32), account: "acc1" };
    const successions = (list: (typeof succession)[]) => ({ kind: "successions" as const, sequence: 1, issued: "2026-10-18T12:00:00Z", successions: list });
    expect(catalogListChanges("successions", successions([succession]), successions([{ ...succession, new: "3".repeat(32) }]))).toMatchObject([{ change: "changed", id: succession.old }]);
  });
});

describe("the rules list", () => {
  const entries = [
    { rule: "save", type: "ini" },
    { rule: "organize", type: "sc2replay", home: ["Replays", "Multiplayer"], roots: ["Documents", "Saved Games"] },
    { rule: "secret-word", word: "steamguard" },
    { rule: "secret-ending", ending: "pw" },
  ];

  it("reads back as file rules with its sequence", () => {
    const list = nextCatalogList("rules", entries, null, new Date("2026-12-01T12:00:00Z"));
    const read = readCatalogList("rules", signCatalogList(list, catalogue), publicKey);
    expect(read).not.toBeNull();
    expect(fileRulesOf(read!)).toEqual({
      sequence: 1,
      save: ["ini"],
      organize: [{ type: "sc2replay", home: ["Replays", "Multiplayer"], roots: ["Documents", "Saved Games"] }],
      secretWords: ["steamguard"],
      secretEndings: ["pw"],
    });
    expect(ruleEntries(fileRulesOf(read!))).toEqual(entries);
  });

  it("never signs or reads a list that names what a hard limit refuses, whole", () => {
    for (const bad of [{ rule: "save", type: "exe" }, { rule: "save", type: "lnk" }, { rule: "organize", type: "png", home: ["Shots"], roots: ["AppData/Roaming"] }, { rule: "organize", type: "png", home: [".."], roots: ["Documents"] }, { rule: "save", type: "ini" }]) {
      expect(ruleEntriesProblem([...entries, bad]), JSON.stringify(bad)).not.toBeNull();
      expect(() => nextCatalogList("rules", [...entries, bad], null, new Date())).toThrow();
      // Signed anyway, by hand: the app and the service still read nothing of it.
      const payload = JSON.stringify({ kind: "rules", sequence: 2, issued: "2026-12-01T12:00:00Z", rules: [...entries, bad] });
      const text = JSON.stringify({ format: "tavora-catalog-list-1", payload, signature: sign(null, Buffer.from(payload), catalogue).toString("base64") });
      expect(readCatalogList("rules", text, publicKey)).toBeNull();
    }
  });

  it("leaves out what a newer Tavora's list adds, so the rest still counts and nothing reads wider than signed", () => {
    // A kind it doesn't know, and a known kind with a field it doesn't know (which might narrow it), are left out.
    const newer = [...entries, { rule: "save", type: "dat", onlyIn: ["Saves"] }, { rule: "local-only", type: "ini" }, { rule: "secret-word", word: "guard", onlyIn: ["x"] }];
    const list = nextCatalogList("rules", newer, null, new Date());
    const rules = fileRulesOf(readCatalogList("rules", signCatalogList(list, catalogue), publicKey)!);
    expect(rules.save).toEqual(["ini"]);
    // A secret word only ever hides more: read without the field.
    expect(rules.secretWords).toEqual(["steamguard", "guard"]);
  });

  it("names each change by its rule and type, keeping a home's folders in order", () => {
    const before = nextCatalogList("rules", entries, null, new Date("2026-12-01T12:00:00Z"));
    const after = nextCatalogList("rules", [{ rule: "save", type: "png" }, { ...entries[1], home: ["Multiplayer", "Replays"] }, entries[2], entries[3]], before, new Date("2026-12-02T12:00:00Z"));
    expect(catalogListChanges("rules", before, after).map(({ change, id }) => `${change} ${id}`).sort()).toEqual(["added save:png", "changed organize:sc2replay", "removed save:ini"]);
  });
});
