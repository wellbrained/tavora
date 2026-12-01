import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { folderKey, organizeKey, type FolderAccess, type OrganizeAccess, BUILT_IN_FILE_RULES } from "@tavora/module-schema";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { MAX_ORGANIZE_FILES } from "@tavora/sdk/protocol";
import { findMoved, OrganizeHost, type OrganizeHostOptions, type OrganizeQuestion } from "./organize-host";
import { ORGANIZE_DIR, OrganizeStore, type FindMoved } from "./organize-store";

const FOLDER = "Documents/StarCraft II";
const READ: FolderAccess = { path: FOLDER, read: ["sc2replay"] };
const ORGANIZE: OrganizeAccess = { path: FOLDER, types: ["sc2replay"] };
const KEY = organizeKey(ORGANIZE);
const HOME = "Accounts/1/2-S2-1-9/Replays/Multiplayer";
const DAY = 24 * 60 * 60 * 1000;

let dir: string;
let base: string;
let clock: number;
let grants: { folders: string[]; organize?: string[] };
/** When the grant last started to count (grants.ts organizeSince): long ago, unless a test says otherwise. */
let grantedAt: number;
let asked: OrganizeQuestion[];
let changes: number;
let options: OrganizeHostOptions;
let host: OrganizeHost;

const file = (name: string) => path.join(base, ...HOME.split("/"), name);
const item = (name: string, to: string, folders: string[] = []) => ({ path: `${HOME}/${name}`, name: to, folders });
const here = async () => (await readdir(file(""), { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => path.relative(file(""), path.join(entry.parentPath, entry.name)).split(path.sep).join("/")).sort();
/** A replay that last changed `age` ago. */
async function replay(name: string, age = 60_000): Promise<void> {
  await writeFile(file(name), name);
  const when = new Date(Date.now() - age);
  await utimes(file(name), when, when);
}
const newStore = (find = findMoved) => new OrganizeStore(path.join(dir, "data"), "local", "local.replays", find, () => clock);
const saved = () => path.join(dir, "data", ORGANIZE_DIR, "local", "local.replays", "organize.json");
/** As after a restart: what is on the disk, nothing from memory. */
function restart(store = newStore()): OrganizeHost {
  options = { ...options, store };
  return (host = new OrganizeHost(options));
}
/** Automatic turned on an hour ago, so a replay of a minute ago is new. */
async function automaticOn(): Promise<void> {
  clock = Date.now() - 60 * 60_000;
  expect(await host.setAutomatic(FOLDER, true)).toBe(true);
  clock = Date.now();
}

beforeEach(async () => {
  dir = await realpath(await mkdtemp(path.join(tmpdir(), "tavora-organize-host-")));
  base = path.join(dir, "StarCraft II");
  await mkdir(file(""), { recursive: true });
  clock = Date.now();
  grantedAt = 0;
  grants = { folders: [folderKey(READ)], organize: [KEY] };
  asked = [];
  changes = 0;
  options = {
    store: newStore(),
    asks: () => ({ folders: [READ], organize: [ORGANIZE] }),
    allowed: () => grants,
    grantedSince: (key) => (grants.organize?.includes(key) ? grantedAt : null),
    find: async () => base,
    confirm: async (question) => void asked.push(question) === undefined,
    confirmAutomatic: async () => true,
    changed: () => void changes++,
    rules: () => BUILT_IN_FILE_RULES,
  };
  host = new OrganizeHost(options);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("by hand", () => {
  test("shows every new name and folder, and moves them after a yes, older ones too", async () => {
    await replay("a.SC2Replay", 400 * DAY);
    await replay("b.SC2Replay");
    expect(await host.organize(FOLDER, [item("a.SC2Replay", "Win", ["Ladder"]), item("b.SC2Replay", "Loss"), item("gone.SC2Replay", "x")])).toEqual([
      { path: `${HOME}/gone.SC2Replay`, skipped: "missing" },
      { path: `${HOME}/a.SC2Replay`, to: `${HOME}/Ladder/Win.SC2Replay` },
      { path: `${HOME}/b.SC2Replay`, to: `${HOME}/Loss.SC2Replay` },
    ]);
    expect(asked).toEqual([{ type: "sc2replay", files: [{ from: "a.SC2Replay", folder: ["Ladder"], name: "Win.SC2Replay" }, { from: "b.SC2Replay", folder: [], name: "Loss.SC2Replay" }] }]);
    expect(await here()).toEqual(["Ladder/Win.SC2Replay", "Loss.SC2Replay"]);
    expect(changes).toBe(1);
  });

  test("moves and keeps nothing after a no", async () => {
    await replay("a.SC2Replay");
    options.confirm = async () => false;
    expect(await host.organize(FOLDER, [item("a.SC2Replay", "Win", ["Ladder"])])).toBeNull();
    expect([await readdir(file("")), changes]).toEqual([["a.SC2Replay"], 0]);
  });

  test("asks nothing when there is nothing to move", async () => {
    expect(await host.organize(FOLDER, [item("gone.SC2Replay", "x")])).toEqual([{ path: `${HOME}/gone.SC2Replay`, skipped: "missing" }]);
    expect(asked).toEqual([]);
  });

  test("a grant taken back, or another folder chosen, while the user was asked moves nothing", async () => {
    await replay("a.SC2Replay");
    options.confirm = async () => {
      grants = { folders: grants.folders };
      return true;
    };
    await expect(host.organize(FOLDER, [item("a.SC2Replay", "Win")])).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    grants = { folders: [folderKey(READ)], organize: [KEY] };
    let places = [base, path.join(dir, "Other")];
    options.confirm = async () => true;
    options.find = async () => places.shift()!;
    await expect(host.organize(FOLDER, [item("a.SC2Replay", "Win")])).rejects.toMatchObject({ code: "CONFLICT" });
    places = [];
    expect(await here()).toEqual(["a.SC2Replay"]);
  });

  test("needs a grant of its own: one to read the folder isn't enough", async () => {
    await replay("a.SC2Replay");
    for (const now of [{ folders: [folderKey(READ)] }, { folders: [], organize: [KEY] }, { folders: [folderKey(READ)], organize: [folderKey(READ)] }]) {
      grants = now;
      await expect(host.organize(FOLDER, [item("a.SC2Replay", "Win")])).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
      await expect(host.setAutomatic(FOLDER, true)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    }
    expect((await host.state(FOLDER)).allowed).toBe(false);
  });

  test("moves one file once, whatever its path is written like, and refuses lists that are none", async () => {
    await replay("a.SC2Replay");
    const results = await host.organize(FOLDER, [item("a.SC2Replay", "Win"), item("A.SC2Replay", "Loss")]);
    expect(results?.filter((result) => "to" in result)).toHaveLength(1);
    const twice = [item("a", "x"), item("a", "y")];
    const many = Array.from({ length: MAX_ORGANIZE_FILES + 1 }, (_, index) => item(`${index}`, "x"));
    for (const wrong of [null, [], "a", [1], [{ path: "a" }], twice, many]) await expect(host.organize(FOLDER, wrong)).rejects.toMatchObject({ code: "INVALID_PARAMS" });
  });

  test("nothing moves when the plan can't be saved first", async () => {
    await replay("a.SC2Replay");
    // A folder where the file goes: it can't be read or written.
    await mkdir(saved(), { recursive: true });
    await expect(host.organize(FOLDER, [item("a.SC2Replay", "Win")])).rejects.toThrow();
    expect(await here()).toEqual(["a.SC2Replay"]);
  });
});

describe("automatically", () => {
  test("is off again once the grant was gone and given again, also when it was on before", async () => {
    await automaticOn();
    await replay("a.SC2Replay");
    // Removed and added again, a folder taken back and allowed again, or a grants file an older Tavora wrote: the
    // grant starts to count anew, after automatic was turned on.
    grantedAt = Date.now();
    await expect(host.organizeNew(FOLDER, [item("a.SC2Replay", "Win")])).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(await host.state(FOLDER)).toMatchObject({ allowed: true, automatic: false });
    // And it stays off: only Tavora's question turns it on again.
    grantedAt = 0;
    expect(await host.state(FOLDER)).toMatchObject({ automatic: false });
    expect(await readdir(file(""))).toContain("a.SC2Replay");
  });

  test("can be turned off without the grant", async () => {
    await automaticOn();
    grants = { folders: [] };
    expect(await host.setAutomatic(FOLDER, false)).toBe(false);
    grants = { folders: [folderKey(READ)], organize: [KEY] };
    expect(await host.state(FOLDER)).toMatchObject({ automatic: false });
  });

  test("writes nothing when no file can move, however often it is asked", async () => {
    await automaticOn();
    await replay("a.SC2Replay");
    await replay("taken.SC2Replay");
    const before = await readFile(saved(), "utf8");
    // A folder by the name of a file can't be made: the replay stays new, and the history isn't written for it.
    for (let round = 0; round < 3; round++) {
      expect(await host.organizeNew(FOLDER, [item("a.SC2Replay", "Win", ["taken.SC2Replay"])])).toEqual([{ path: `${HOME}/a.SC2Replay`, skipped: "not-allowed" }]);
    }
    expect(await readFile(saved(), "utf8")).toBe(before);
  });

  test("only once the user turned it on, in Tavora's question", async () => {
    await replay("a.SC2Replay");
    await expect(host.organizeNew(FOLDER, [item("a.SC2Replay", "Win")])).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    options.confirmAutomatic = async () => false;
    expect(await host.setAutomatic(FOLDER, true)).toBe(false);
    await expect(host.organizeNew(FOLDER, [item("a.SC2Replay", "Win")])).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(await here()).toEqual(["a.SC2Replay"]);
  });

  test("only files that changed since, without a question, also after a restart", async () => {
    await automaticOn();
    await replay("old.SC2Replay", 2 * 60 * 60_000);
    await replay("new.SC2Replay");
    restart();
    expect(await host.organizeNew(FOLDER, [item("old.SC2Replay", "Old"), item("new.SC2Replay", "New")])).toEqual([
      { path: `${HOME}/old.SC2Replay`, skipped: "not-new" },
      { path: `${HOME}/new.SC2Replay`, to: `${HOME}/New.SC2Replay` },
    ]);
    expect(asked).toEqual([]);
  });

  test("each file once: not again for another name, nor after a restart, nor once the user put it back", async () => {
    await automaticOn();
    await replay("a.SC2Replay");
    await host.organizeNew(FOLDER, [item("a.SC2Replay", "Win")]);
    expect(await host.organizeNew(FOLDER, [item("Win.SC2Replay", "Other")])).toEqual([{ path: `${HOME}/Win.SC2Replay`, skipped: "not-new" }]);
    clock += 30 * DAY;
    await rename(file("Win.SC2Replay"), file("a.SC2Replay"));
    restart();
    expect(await host.organizeNew(FOLDER, [item("a.SC2Replay", "Win")])).toEqual([{ path: `${HOME}/a.SC2Replay`, skipped: "not-new" }]);
  });

  test("two calls at once move a file once", async () => {
    await automaticOn();
    await replay("a.SC2Replay");
    const results = (await Promise.all([host.organizeNew(FOLDER, [item("a.SC2Replay", "One")]), host.organizeNew(FOLDER, [item("a.SC2Replay", "Two")])])).flat();
    expect(results.filter((result) => "to" in result)).toHaveLength(1);
    expect(await here()).toHaveLength(1);
  });

  test("stops at the next file when the grant is taken back", async () => {
    await automaticOn();
    await replay("a.SC2Replay");
    await replay("b.SC2Replay");
    let files = 0;
    options.allowed = () => {
      // Asked once for the call, then twice for each file: before its folders are made and right before it moves.
      if (++files === 4) grants = { folders: grants.folders };
      return grants;
    };
    const results = await host.organizeNew(FOLDER, [item("a.SC2Replay", "A"), item("b.SC2Replay", "B")]);
    expect(results).toEqual([{ path: `${HOME}/a.SC2Replay`, to: `${HOME}/A.SC2Replay` }, { path: `${HOME}/b.SC2Replay`, skipped: "not-allowed" }]);
  });

  test("off and on again starts from now", async () => {
    await automaticOn();
    await replay("a.SC2Replay");
    expect(await host.setAutomatic(FOLDER, false)).toBe(false);
    expect(await host.setAutomatic(FOLDER, true)).toBe(true);
    expect(await host.organizeNew(FOLDER, [item("a.SC2Replay", "A")])).toEqual([{ path: `${HOME}/a.SC2Replay`, skipped: "not-new" }]);
  });
});

describe("after a crash", () => {
  /** A batch saved before its files move, with Tavora ending before it is finished. */
  async function crashed(move: () => Promise<void>): Promise<void> {
    await automaticOn();
    await replay("a.SC2Replay");
    await replay("b.SC2Replay");
    options.store.finish = async () => {
      throw new Error("Tavora ended");
    };
    await expect(host.organizeNew(FOLDER, [item("a.SC2Replay", "Win", ["Ladder"]), item("b.SC2Replay", "Loss")])).rejects.toThrow("Tavora ended");
    await move();
  }

  test("finds what moved by its id, also under a number, and never moves it again", async () => {
    await crashed(async () => {
      // The second file had not moved yet, and the first got a number.
      await rename(file("Loss.SC2Replay"), file("b.SC2Replay"));
      await rename(file("Ladder/Win.SC2Replay"), file("Ladder/Win (2).SC2Replay"));
      await writeFile(file("Ladder/Win.SC2Replay"), "another");
    });
    restart();
    // What had moved isn't new any more, what hadn't still is.
    expect(await host.organizeNew(FOLDER, [item("Ladder/Win (2).SC2Replay", "Win"), item("b.SC2Replay", "Loss")])).toEqual([
      { path: `${HOME}/Ladder/Win (2).SC2Replay`, skipped: "not-new" },
      { path: `${HOME}/b.SC2Replay`, to: `${HOME}/Loss.SC2Replay` },
    ]);
    expect(await here()).toEqual(["Ladder/Win (2).SC2Replay", "Ladder/Win.SC2Replay", "Loss.SC2Replay"]);
  });

  test("keeps the batch while its folder can't be looked at, and settles it once it can", async () => {
    await crashed(async () => {});
    const away = path.join(dir, "unplugged");
    await rename(base, away);
    const looked = vi.fn<FindMoved>(findMoved);
    restart(newStore(looked));
    await host.state(FOLDER);
    expect(await looked.mock.results[0]!.value).toBe("unknown");
    // Saving something else meanwhile doesn't drop it.
    await host.setAutomatic(FOLDER, false);
    await rename(away, base);
    looked.mockClear();
    restart(newStore(looked));
    await host.state(FOLDER);
    expect(looked.mock.calls.map(([batch]) => batch.files.length)).toEqual([2]);
    expect(await looked.mock.results[0]!.value).toHaveLength(2);
  });
});

test("a saved file that names places outside the folder, or other kinds of files, is never followed", async () => {
  await mkdir(path.dirname(saved()), { recursive: true });
  const one = { from: `${HOME}/a.SC2Replay`, home: HOME, folders: [], name: "Win", extension: ".SC2Replay", id: "1:42", modifiedAt: 1, to: null };
  const batch = (files: unknown[], open = true) => ({ id: "0123456789abcdef", at: clock, automatic: false, folder: FOLDER, base, open, files });
  const wrong = [
    { ...one, from: "../a" },
    { ...one, to: "C:/a" },
    { ...one, to: "Desktop/Win.SC2Replay" },
    { ...one, to: `${HOME}/Win.exe` },
    { ...one, from: `${HOME}/a.exe`, extension: ".exe" },
    { ...one, name: "../../a" },
    { ...one, folders: [".."] },
    { ...one, id: "x" },
    null,
  ];
  await writeFile(
    saved(),
    JSON.stringify({ version: 1, automatic: { "Documents/Game|exe": 1 }, handled: "all", batches: [batch([...wrong, one]), { ...batch([one]), base: "relative" }, batch([one], false), batch(wrong)] }),
  );
  const looked = vi.fn<FindMoved>(async () => "unknown");
  expect(await newStore(looked).automatic()).toEqual([]);
  // Only the one well-formed file of the one open batch is looked for.
  expect(looked.mock.calls.map(([found]) => found.files.length)).toEqual([1]);
});
