import { link, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { OrganizeFile } from "@tavora/sdk/protocol";
import { ORGANIZE_TYPES, type FolderAccess, type OrganizeAccess } from "@tavora/module-schema";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { homeOf, isOrganizeItem, MAX_ORGANIZE_FOLDERS, moveBack, moveFile, ORGANIZE_KINDS, planMove, SETTLED_MS, type PlannedMove } from "./organize-files";

const READ: FolderAccess = { path: "Documents/StarCraft II", read: ["sc2replay", "txt"], names: ["lnk"] };
const ORGANIZE: OrganizeAccess = { path: "Documents/StarCraft II", types: ["sc2replay"] };
const HOME = ["Accounts", "1", "2-S2-1-9", "Replays", "Multiplayer"];
const OTHER = ["Accounts", "1", "2-S2-1-10", "Replays", "Multiplayer"];

let dir: string;
let base: string;
const at = (...names: string[]) => path.join(base, ...HOME, ...names);
const item = (file: string, name: string, folders: string[] = []): OrganizeFile => ({ path: [...HOME, file].join("/"), name, folders });

/** A replay that is finished: not changed for a while. */
async function replay(file: string, content = file, age = 60_000): Promise<void> {
  await mkdir(path.dirname(at(file)), { recursive: true });
  await writeFile(at(file), content);
  const when = new Date(Date.now() - age);
  await utimes(at(file), when, when);
}

const plan = (what: OrganizeFile) => planMove(base, what, READ, ORGANIZE);
async function planned(what: OrganizeFile): Promise<PlannedMove> {
  const result = await plan(what);
  if (typeof result === "string") throw new Error(`skipped: ${result}`);
  return result;
}
async function move(what: OrganizeFile, { before, allowed = () => true }: { before?: (to: string[]) => Promise<void>; allowed?: () => boolean } = {}) {
  return moveFile(base, await planned(what), READ, ORGANIZE, allowed, undefined, before);
}

beforeEach(async () => {
  dir = await realpath(await mkdtemp(path.join(tmpdir(), "tavora-organize-")));
  base = path.join(dir, "StarCraft II");
  await mkdir(at(), { recursive: true });
  await mkdir(path.join(base, ...OTHER), { recursive: true });
});
afterEach(() => rm(dir, { recursive: true, force: true }));

test("every type a manifest can name has its rules here, and the other way round", () => {
  expect(Object.keys(ORGANIZE_KINDS).sort()).toEqual([...ORGANIZE_TYPES].sort());
});

describe("planMove", () => {
  test("takes a finished replay below Replays/Multiplayer and keeps its extension as written", async () => {
    await replay("Rainfall LE (2).SC2Replay");
    expect(await planned(item("Rainfall LE (2).SC2Replay", "2026-10-05 18.55 - Brain (Z) vs Foe (P)", ["Ladder", "Patch 5.0.16"]))).toMatchObject({
      from: [...HOME, "Rainfall LE (2).SC2Replay"],
      home: HOME,
      folders: ["Ladder", "Patch 5.0.16"],
      extension: ".SC2Replay",
    });
  });

  test("refuses other types, also ones the module may read, and places outside the home", async () => {
    await replay("notes.txt");
    await replay("a.SC2Replay");
    expect(await plan(item("notes.txt", "x"))).toBe("not-allowed");
    await writeFile(path.join(base, "loose.SC2Replay"), "x");
    expect(await plan({ path: "loose.SC2Replay", name: "x", folders: [] })).toBe("not-allowed");
    for (const wrong of ["", "../a.SC2Replay", `${HOME.join("/")}/../a.SC2Replay`, `${HOME.join("\\")}\\a.SC2Replay`, "C:/a.SC2Replay", `${HOME.join("/")}/a.SC2Replay:stream`]) {
      expect(await plan({ path: wrong, name: "x", folders: [] }), wrong).toBe("not-allowed");
    }
    expect(await planMove(base, item("a.SC2Replay", "x"), { ...READ, path: "Documents/Other" }, ORGANIZE)).toBe("not-allowed");
    expect(await planMove(base, item("a.SC2Replay", "x"), { path: READ.path, names: ["sc2replay"] }, ORGANIZE)).toBe("not-allowed");
  });

  test("refuses names and folders that lead somewhere else, mean something to Windows or hide what they are", async () => {
    await replay("a.SC2Replay");
    const names = ["", ".", "..", "a/b", "a\\b", "a:b", "a*", "CON", "nul.x", "COM1", ".hidden", "ends with dot.", "ends with space ", " starts with space", "line\nbreak", "a\u202egpj", "e\u0301", "x".repeat(181), "credentials", "a​b", "a b", "ㅤ", "a∕b", "a／b", "Network", "User Data"];
    for (const name of names) {
      expect(await plan(item("a.SC2Replay", name)), JSON.stringify(name)).toBe("bad-name");
      expect(await plan(item("a.SC2Replay", "fine", [name])), `folder ${JSON.stringify(name)}`).toBe("bad-name");
    }
    expect(await plan(item("a.SC2Replay", "fine", Array.from({ length: MAX_ORGANIZE_FOLDERS + 1 }, () => "a")))).toBe("bad-name");
    expect(await plan(item("a.SC2Replay", "x".repeat(170), ["y".repeat(60), "z".repeat(60)]))).toBe("bad-name");
  });

  test("leaves a replay that changed a moment ago, or at a time still to come", async () => {
    await replay("new.SC2Replay", "x", SETTLED_MS - 5_000);
    await replay("future.SC2Replay", "x", -60_000);
    expect(await plan(item("new.SC2Replay", "x"))).toBe("not-finished");
    expect(await plan(item("future.SC2Replay", "x"))).toBe("not-finished");
  });

  test("leaves one that has its place, also with the number a taken name got, but not for its case", async () => {
    await replay("Game.SC2Replay");
    await replay("Game (2).SC2Replay");
    expect(await plan(item("Game.SC2Replay", "Game"))).toBe("unchanged");
    expect(await plan(item("Game (2).SC2Replay", "Game"))).toBe("unchanged");
    expect(await planned(item("Game.SC2Replay", "GAME"))).toBeTruthy();
  });

  test("takes no folder, no file that is gone and no file with a second name, and tells them apart from none", async () => {
    await mkdir(at("folder.SC2Replay"));
    await replay("two names.SC2Replay");
    await link(at("two names.SC2Replay"), path.join(dir, "outside"));
    // Each answers as if it weren't there, as a read does: the module learns nothing it couldn't list.
    expect(await plan(item("folder.SC2Replay", "x"))).toBe("missing");
    expect(await plan(item("gone.SC2Replay", "x"))).toBe("missing");
    expect(await plan(item("two names.SC2Replay", "x"))).toBe("missing");
  });

  test("never says whether a file it may not see is there", async () => {
    await mkdir(at(".git"), { recursive: true });
    await writeFile(at(".git/config"), "x");
    await writeFile(at("credentials"), "x");
    await writeFile(at("notes.txt"), "x");
    // There or not, the same answer, before the disk is asked.
    for (const name of [".git/config", ".git/nothing", "credentials", "credentials2", "notes.txt", "nothing.txt"]) {
      expect(await plan(item(name, "x")), name).toBe("not-allowed");
    }
  });

  test("takes no file behind a junction", async () => {
    const outside = path.join(dir, "outside");
    await mkdir(outside);
    await writeFile(path.join(outside, "a.SC2Replay"), "x");
    await symlink(outside, at("linked"), "junction");
    expect(await plan(item("linked/a.SC2Replay", "x"))).toBe("missing");
  });
});

test("the home is the profile's own Replays/Multiplayer, whatever folders are inside it", () => {
  expect(homeOf([...HOME, "Ladder", "a.SC2Replay"], "sc2replay")).toEqual(HOME);
  expect(homeOf([...HOME, "Replays", "Multiplayer", "a.SC2Replay"], "sc2replay")).toEqual(HOME);
  expect(homeOf([...HOME], "sc2replay")).toBeNull();
  expect(homeOf(["Replays", "a.SC2Replay"], "sc2replay")).toBeNull();
  expect(homeOf([...HOME, "a.exe"], "constructor")).toBeNull();
});

describe("moveFile", () => {
  test("renames and moves it into new folders, the same file with the same content and time", async () => {
    await replay("Rainfall LE.SC2Replay", "content");
    const before = await stat(at("Rainfall LE.SC2Replay"), { bigint: true });
    expect(await move(item("Rainfall LE.SC2Replay", "Win", ["Ladder", "2026"]))).toEqual({ to: [...HOME, "Ladder", "2026", "Win.SC2Replay"] });
    const after = await stat(at("Ladder", "2026", "Win.SC2Replay"), { bigint: true });
    expect([after.ino, after.mtimeMs, after.size]).toEqual([before.ino, before.mtimeMs, before.size]);
    expect(await readFile(at("Ladder", "2026", "Win.SC2Replay"), "utf8")).toBe("content");
    expect(await readdir(at())).toEqual(["Ladder"]);
  });

  test("numbers a taken name and replaces nothing", async () => {
    await replay("a.SC2Replay", "A");
    await replay("Win.SC2Replay", "first");
    await replay("Win (2).SC2Replay", "second");
    expect(await move(item("a.SC2Replay", "Win"))).toEqual({ to: [...HOME, "Win (3).SC2Replay"] });
    const read = (name: string) => readFile(at(name), "utf8");
    expect([await read("Win.SC2Replay"), await read("Win (2).SC2Replay"), await read("Win (3).SC2Replay")]).toEqual(["first", "second", "A"]);
  });

  test("replaces nothing when the name is taken right before the rename", async () => {
    await replay("a.SC2Replay", "A");
    let first = true;
    const before = async (to: string[]) => {
      if (first) await writeFile(path.join(base, ...to), "other program");
      first = false;
    };
    expect(await move(item("a.SC2Replay", "Win"), { before })).toEqual({ to: [...HOME, "Win (2).SC2Replay"] });
    expect(await readFile(at("Win.SC2Replay"), "utf8")).toBe("other program");
  });

  test("tries one name after the other", async () => {
    await replay("a.SC2Replay");
    await replay("Win.SC2Replay");
    const told: string[] = [];
    await move(item("a.SC2Replay", "Win"), { before: async (to) => void told.push(to.at(-1)!) });
    expect(told).toEqual(["Win.SC2Replay", "Win (2).SC2Replay"]);
  });

  test("leaves it when it became another file, or the grant was taken back, right before the rename", async () => {
    await replay("a.SC2Replay", "A");
    const swap = async () => {
      await rename(at("a.SC2Replay"), at("kept.SC2Replay"));
      await replay("a.SC2Replay", "another");
    };
    expect(await move(item("a.SC2Replay", "Win"), { before: swap })).toBe("missing");
    expect(await readFile(at("a.SC2Replay"), "utf8")).toBe("another");
    expect(await move(item("a.SC2Replay", "Win"), { allowed: () => false })).toBe("not-allowed");
    expect((await readdir(at())).sort()).toEqual(["a.SC2Replay", "kept.SC2Replay"]);
  });

  test("never goes through a junction, there from the start or put there right before the rename", async () => {
    const outside = path.join(dir, "outside");
    await mkdir(outside);
    await replay("a.SC2Replay");
    await symlink(outside, at("Ladder"), "junction");
    expect(await move(item("a.SC2Replay", "Win", ["Ladder"]))).toBe("not-allowed");
    const swap = async () => {
      await rm(at("2026"), { recursive: true, force: true });
      await symlink(outside, at("2026"), "junction");
    };
    expect(await move(item("a.SC2Replay", "Win", ["2026"]), { before: swap })).toBe("not-allowed");
    expect(await readdir(outside)).toEqual([]);
    expect((await lstat(at("a.SC2Replay"))).isFile()).toBe(true);
  });

  test("leaves it when a file has the name of a folder", async () => {
    await replay("a.SC2Replay");
    await writeFile(at("Ladder"), "a file");
    expect(await move(item("a.SC2Replay", "Win", ["Ladder"]))).toBe("not-allowed");
    expect(await readFile(at("Ladder"), "utf8")).toBe("a file");
  });

  test("uses a folder that is there in another case, as it is written", async () => {
    await replay("a.SC2Replay");
    await mkdir(at("LADDER"));
    const result = await move(item("a.SC2Replay", "Win", ["Ladder"]));
    const written = process.platform === "win32" ? "LADDER" : "Ladder";
    expect(result).toEqual({ to: [...HOME, written, "Win.SC2Replay"] });
  });
});

describe("moveBack", () => {
  async function moved() {
    await replay("a.SC2Replay", "A");
    const what = await planned(item("a.SC2Replay", "Win", ["Ladder"]));
    const result = await moveFile(base, what, READ, ORGANIZE, () => true);
    if (typeof result === "string") throw new Error(result);
    return { from: what.from, to: result.to, id: what.id };
  }

  test("puts the file back where it was", async () => {
    const done = await moved();
    expect(await moveBack(base, done)).toBe("done");
    expect(await readFile(at("a.SC2Replay"), "utf8")).toBe("A");
  });

  test("replaces nothing when its old name is taken", async () => {
    const done = await moved();
    await replay("a.SC2Replay", "a new game");
    expect(await moveBack(base, done)).toBe("taken");
    expect([await readFile(at("a.SC2Replay"), "utf8"), await readFile(at("Ladder", "Win.SC2Replay"), "utf8")]).toEqual(["a new game", "A"]);
  });

  test("leaves one the user moved, and another file put in its place", async () => {
    const done = await moved();
    await rename(at("Ladder", "Win.SC2Replay"), at("mine.SC2Replay"));
    expect(await moveBack(base, done)).toBe("moved");
    await writeFile(at("Ladder", "Win.SC2Replay"), "another");
    expect(await moveBack(base, done)).toBe("moved");
    expect((await readdir(at())).sort()).toEqual(["Ladder", "mine.SC2Replay"]);
  });
});

test("only items with a path, a name and folders are items", () => {
  expect(isOrganizeItem({ path: "a", name: "b", folders: [] })).toBe(true);
  for (const wrong of [null, [], "a", { path: "a", name: "b" }, { path: 1, name: "b", folders: [] }, { path: "a", name: "b", folders: [1] }]) expect(isOrganizeItem(wrong)).toBe(false);
});
