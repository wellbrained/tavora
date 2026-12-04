import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PanelErrors } from "./panel-errors";

// The panel error count a "stops working" report sends: per module, since the installed version, kept on this PC.

let dir: string;
let file: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "tavora-panel-errors-"));
  file = path.join(dir, "panel-errors.json");
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("PanelErrors", () => {
  it("counts each module's errors for its version and keeps them on this PC", async () => {
    const errors = new PanelErrors(file);
    expect(await errors.count("wellbrained.map", "1.3.0")).toBe(0);
    await errors.record("wellbrained.map", "1.3.0");
    await errors.record("wellbrained.map", "1.3.0");
    await errors.record("wellbrained.notes", "2.0.0");
    expect(await errors.count("wellbrained.map", "1.3.0")).toBe(2);
    expect(await errors.count("wellbrained.notes", "2.0.0")).toBe(1);

    const again = new PanelErrors(file);
    expect(await again.count("wellbrained.map", "1.3.0")).toBe(2);
    // Only the count is kept: no error text, no paths.
    expect(Object.keys(JSON.parse(await readFile(file, "utf8")).modules["wellbrained.map"]).sort()).toEqual(["at", "errors", "version"]);
  });

  it("starts again at a new version", async () => {
    const errors = new PanelErrors(file);
    await errors.record("wellbrained.map", "1.3.0");
    await errors.record("wellbrained.map", "1.3.0");
    expect(await errors.count("wellbrained.map", "1.3.1")).toBe(0);
    await errors.record("wellbrained.map", "1.3.1");
    expect(await errors.count("wellbrained.map", "1.3.1")).toBe(1);
    expect(await errors.count("wellbrained.map", "1.3.0")).toBe(0);
  });

  it("stops counting at the most a report can carry", async () => {
    await writeFile(file, JSON.stringify({ v: 1, modules: { "wellbrained.map": { version: "1.3.0", errors: 9_999, at: 1 } } }));
    const errors = new PanelErrors(file);
    await errors.record("wellbrained.map", "1.3.0");
    await errors.record("wellbrained.map", "1.3.0");
    expect(await errors.count("wellbrained.map", "1.3.0")).toBe(10_000);
  });

  it("keeps at most 500 modules, dropping the longest quiet ones", async () => {
    // A full file to start from (one write in the test, not 500, so it stays quick on a busy machine).
    const full = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`m.${i}`, { version: "1.0.0", errors: 1, at: i + 1 }]));
    await writeFile(file, JSON.stringify({ v: 1, modules: full }));
    const errors = new PanelErrors(file, () => 1000);
    await errors.record("m.new", "1.0.0");
    expect(await errors.count("m.0", "1.0.0")).toBe(0);
    expect(await errors.count("m.1", "1.0.0")).toBe(1);
    expect(await errors.count("m.new", "1.0.0")).toBe(1);
    expect(Object.keys(JSON.parse(await readFile(file, "utf8")).modules)).toHaveLength(500);
  });

  it("starts again from a file it can't read, and skips entries that make no sense", async () => {
    await writeFile(file, "{ not json");
    expect(await new PanelErrors(file).count("wellbrained.map", "1.3.0")).toBe(0);
    await writeFile(file, JSON.stringify({ v: 1, modules: { a: { version: "1.0.0", errors: -1, at: 1 }, b: { version: 2, errors: 1, at: 1 }, c: { version: "1.0.0", errors: 3, at: 1 } } }));
    const errors = new PanelErrors(file);
    expect(await errors.count("a", "1.0.0")).toBe(0);
    expect(await errors.count("b", "2")).toBe(0);
    expect(await errors.count("c", "1.0.0")).toBe(3);
  });
});
