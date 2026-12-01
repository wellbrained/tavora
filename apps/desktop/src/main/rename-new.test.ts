import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { renameNew } from "./rename-new";

let dir: string;
const at = (...names: string[]) => path.join(dir, ...names);
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "tavora-rename-new-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

test("renames a file into another folder, keeping the file itself and its modified time", async () => {
  await writeFile(at("old"), "replay");
  await utimes(at("old"), new Date(1_700_000_000_000), new Date(1_700_000_000_000));
  await mkdir(at("Ladder"));
  const before = await stat(at("old"), { bigint: true });
  expect(await renameNew(at("old"), at("Ladder", "new"))).toBe("done");
  const after = await stat(at("Ladder", "new"), { bigint: true });
  expect([after.ino, after.mtimeMs, after.nlink]).toEqual([before.ino, before.mtimeMs, 1n]);
  expect(await readdir(dir)).toEqual(["Ladder"]);
});

test("never replaces a file or a folder: both stay as they were", async () => {
  await writeFile(at("a"), "A");
  await writeFile(at("b"), "B");
  await mkdir(at("folder"));
  expect(await renameNew(at("a"), at("b"))).toBe("taken");
  expect(await renameNew(at("a"), at("folder"))).toBe("taken");
  expect([await readFile(at("a"), "utf8"), await readFile(at("b"), "utf8")]).toEqual(["A", "B"]);
});

test("many files renamed to one name at once: exactly one gets it and none is lost", async () => {
  for (let round = 0; round < 20; round++) {
    const names = Array.from({ length: 12 }, (_, index) => `${round}-${index}`);
    await Promise.all(names.map((name) => writeFile(at(name), name)));
    // In the same moment as files another program creates under that name, which fails when it is taken.
    const created = writeFile(at(`target-${round}`), "other program", { flag: "wx" }).then(
      () => 1,
      () => 0,
    );
    const results = await Promise.all(names.map((name) => renameNew(at(name), at(`target-${round}`))));
    const won = results.filter((result) => result === "done").length;
    expect(won + (await created)).toBe(1);
    expect(results.filter((result) => result === "taken")).toHaveLength(names.length - won);
    const left = (await readdir(dir)).filter((name) => name.startsWith(`${round}-`));
    const inTarget = await readFile(at(`target-${round}`), "utf8");
    expect([...left, ...(inTarget === "other program" ? [] : [inTarget])].sort()).toEqual([...names].sort());
    for (const name of left) expect(await readFile(at(name), "utf8")).toBe(name);
  }
});

test("says when the file or the folder is gone, and leaves the file", async () => {
  await writeFile(at("a"), "A");
  expect(await renameNew(at("gone"), at("b"))).toBe("missing");
  expect(await renameNew(at("a"), at("no folder", "b"))).toBe("missing");
  expect(await readFile(at("a"), "utf8")).toBe("A");
});

test.runIf(process.platform === "win32")("changes only the case of a name, and works on paths over 260 characters", async () => {
  await writeFile(at("Case"), "x");
  expect(await renameNew(at("Case"), at("case"))).toBe("done");
  expect(await readdir(dir)).toEqual(["case"]);
  const deep = at("d".repeat(120), "e".repeat(120));
  await mkdir(deep, { recursive: true });
  expect(await renameNew(at("case"), path.join(deep, "f".repeat(60)))).toBe("done");
  expect(await readdir(deep)).toEqual(["f".repeat(60)]);
});
