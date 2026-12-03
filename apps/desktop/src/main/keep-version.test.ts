// Keep this version (library.ts): a setting of this PC, kept in `pc`, which a Tavora that doesn't know it keeps as it is.
import { describe, expect, it } from "vitest";
import { parseCatalogVersion } from "./catalog-client";
import { emptyLibrary, isVersionKept, keptVersions, sanitizeLibrary, setVersionKept } from "./library";

const OWNER = "0123456789abcdef0123456789abcdef";

describe("Keep this version", () => {
  it("is on per owner and module, and off again leaves no trace", () => {
    const library = emptyLibrary();
    expect(isVersionKept(library, OWNER, "wellbrained.map")).toBe(false);
    expect(setVersionKept(library, OWNER, "wellbrained.map", true)).toBe(true);
    expect(setVersionKept(library, OWNER, "wellbrained.map", true)).toBe(false);
    expect(isVersionKept(library, OWNER, "wellbrained.map")).toBe(true);
    // Another owner's copy of the same id isn't kept.
    expect(isVersionKept(library, "f".repeat(32), "wellbrained.map")).toBe(false);
    expect(library.pc).toEqual({ keepVersion: [`${OWNER}:wellbrained.map`] });
    expect(setVersionKept(library, OWNER, "wellbrained.map", false)).toBe(true);
    expect(library.pc).toEqual({});
  });

  it("is saved in this PC's settings and read back, next to settings a newer Tavora put there", () => {
    const library = emptyLibrary();
    library.pc = { later: { kept: 1 } };
    setVersionKept(library, OWNER, "wellbrained.map", true);
    const read = sanitizeLibrary(JSON.parse(JSON.stringify(library)));
    expect(isVersionKept(read, OWNER, "wellbrained.map")).toBe(true);
    expect(read.pc.later).toEqual({ kept: 1 });
  });

  it("reads only well-formed entries", () => {
    const library = emptyLibrary();
    library.pc = { keepVersion: [`${OWNER}:wellbrained.map`, 4, "no-colon", `${OWNER}:wellbrained.map`, "a:b:c"] };
    expect(keptVersions(library)).toEqual([`${OWNER}:wellbrained.map`]);
    library.pc = { keepVersion: "all" };
    expect(keptVersions(library)).toEqual([]);
  });
});

describe("parseCatalogVersion", () => {
  const sha256 = "a".repeat(64);

  it("reads a version a service from before 2026-12 sends as neither installable nor taken back", () => {
    expect(parseCatalogVersion({ version: "1.2.1", publishedAt: "2026-11-01T00:00:00.000Z", notes: ["Fix."] })).toEqual({ version: "1.2.1", publishedAt: "2026-11-01T00:00:00.000Z", notes: ["Fix."] });
  });

  it("keeps a zip only while the catalog hands it out and its fields have the right shape", () => {
    expect(parseCatalogVersion({ version: "1.2.1", publishedAt: "", notes: [], sha256, size: 1234, available: true, pulled: false })).toEqual({ version: "1.2.1", publishedAt: "", notes: [], zip: { sha256, size: 1234 }, available: true });
    expect(parseCatalogVersion({ version: "1.2.1", publishedAt: "", notes: [], sha256, size: 1234, available: false, pulled: false })).toEqual({ version: "1.2.1", publishedAt: "", notes: [] });
    expect(parseCatalogVersion({ version: "1.2.1", publishedAt: "", notes: [], sha256: "nope", size: 1234, available: true })).toEqual({ version: "1.2.1", publishedAt: "", notes: [] });
    expect(parseCatalogVersion({ version: "1.2.1", publishedAt: "", notes: [], sha256, size: -1, available: true })).toEqual({ version: "1.2.1", publishedAt: "", notes: [] });
  });

  it("never makes a taken-back version installable, and keeps its reason as plain text", () => {
    expect(parseCatalogVersion({ version: "1.3.0", publishedAt: "", notes: ["New."], sha256, size: 1234, available: true, pulled: true, reason: "Crashes‮ on start" })).toEqual({
      version: "1.3.0",
      publishedAt: "",
      notes: ["New."],
      pulled: true,
      reason: "Crashes on start",
    });
    expect(parseCatalogVersion({ version: "1.3.0", publishedAt: "", notes: [], pulled: true, reason: "x".repeat(201) })).toEqual({ version: "1.3.0", publishedAt: "", notes: [], pulled: true });
  });
});
