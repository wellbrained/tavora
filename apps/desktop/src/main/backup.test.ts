import { mkdir, mkdtemp, readdir, readFile, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BACKUP_ON_QUIT_AFTER_MS, backupData, backupDueOnQuit, backupsDir, dayName, holdBackups, KEPT_BEFORE_HOLD, lastBackupAt, MORE_DATA_FILES, pruneBackups } from "./backup";
import { holdLeftovers, SWEEP_HOLD_DAYS } from "./module-data";
import { GAME_OVERLAYS_FILE } from "./game-overlays";
import { HOTKEYS_FILE } from "./hotkeys";
import { OVERLAYS_FILE } from "./overlays";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "tavora-backup-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const write = async (relative: string, text: string) => {
  const file = path.join(dir, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
};
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12);
const list = (relative = ".") => readdir(path.join(dir, relative)).then((names) => names.sort());

async function seed() {
  await write("library.json", '{"version":1,"games":{}}');
  await write("workspace.json", '{"version":2,"games":{}}');
  await write("profile.json", '{"version":1}');
  await write("module-data/tavora.notes/poe2/storage.json", '{"a":1}');
  await write("module-data/tavora.notes/poe2/documents/plan.json", '{"text":"keep me"}');
  await write("game-icons/poe2-1234abcd.png", "png");
  await write("profile/avatar.png", "png");
  await write("module-blobs/official/tavora.notes/poe2/0123456789abcdef0123456789abcdef.png", "png");
  await write("window.json", "{}");
  await write("module-data/tavora.notes/poe2/storage.json.tmp", "half written");
  await write("hotkeys.json", '{"version":2}');
  await write("game-overlays.json", '{"version":1}');
  await write("overlays.json", '{"version":1}');
  await write("panel-state/p1.json", '{"scroll":3}');
  await write("grants.json", "{}");
}

describe("backupData", () => {
  it("copies workspaces, layouts, profile, module data and pictures into today's folder", async () => {
    await seed();
    const result = await backupData({ userData: dir, now: at(2026, 10, 15) });
    expect(result).toMatchObject({ status: "made", withPictures: true });
    const snap = path.join("backups", "2026-10-15");
    expect(await list(snap)).toEqual(["game-icons", "game-overlays.json", "hotkeys.json", "library.json", "module-blobs", "module-data", "overlays.json", "panel-state", "profile", "profile.json", "workspace.json"]);
    expect(await readFile(path.join(dir, snap, "panel-state/p1.json"), "utf8")).toBe('{"scroll":3}');
    expect(await readFile(path.join(dir, snap, "module-data/tavora.notes/poe2/documents/plan.json"), "utf8")).toBe('{"text":"keep me"}');
    // Disposable files, this PC's own and half-written temp files are left out.
    expect(await list(snap)).not.toContain("window.json");
    expect(await list(snap)).not.toContain("grants.json");
    expect(await list(path.join(snap, "module-data/tavora.notes/poe2"))).toEqual(["documents", "storage.json"]);
  });

  it("makes one snapshot a day and never touches the original data", async () => {
    await seed();
    await backupData({ userData: dir, now: at(2026, 10, 15) });
    await write("library.json", '{"version":1,"games":{"changed":true}}');
    expect(await backupData({ userData: dir, now: at(2026, 10, 15) })).toMatchObject({ status: "exists" });
    expect(await readFile(path.join(dir, "backups/2026-10-15/library.json"), "utf8")).toBe('{"version":1,"games":{}}');
    expect(await readFile(path.join(dir, "library.json"), "utf8")).toContain("changed");
  });

  it("two backups for the same day at once make one snapshot and don't spoil each other's work (hunt 2026-11-25 A8)", async () => {
    await seed();
    const results = await Promise.all([backupData({ userData: dir, now: at(2026, 10, 15) }), backupData({ userData: dir, now: at(2026, 10, 15) })]);
    expect(results.map((result) => result.status).sort()).toEqual(["exists", "made"]);
    expect(await list("backups")).toEqual(["2026-10-15"]);
    expect(await list("backups/2026-10-15")).toContain("library.json");
  });

  it("does nothing for a first start, before any library exists", async () => {
    expect(await backupData({ userData: dir, now: at(2026, 10, 15) })).toEqual({ status: "nothing" });
    expect(await list()).toEqual([]);
  });

  it("keeps the newest seven days and removes the rest", async () => {
    // Nine snapshots of the full seed are a lot of small files; the pruning needs only something to copy.
    await write("library.json", '{"version":1,"games":{}}');
    for (let d = 1; d <= 9; d++) await backupData({ userData: dir, now: at(2026, 10, d) });
    expect(await list("backups")).toEqual(["2026-10-03", "2026-10-04", "2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09"]);
  });

  it("prunes nothing while a sweep hold runs, again once its days are up, and never the backup kept from before it", async () => {
    await write("library.json", '{"version":1,"games":{}}');
    for (let d = 1; d <= 3; d++) await backupData({ userData: dir, now: at(2026, 10, d) });
    // The library is lost on the 4th: the hold keeps the 3rd's snapshot for good.
    const lost = { workspaces: new Set(["old"]), panels: new Set<string>() };
    await holdLeftovers(dir, false, lost, { now: at(2026, 10, 4), backups: holdBackups(dir) });
    for (let d = 4; d <= 12; d++) await backupData({ userData: dir, now: at(2026, 10, d), keep: 3 });
    expect((await list("backups")).length).toBe(12 - 3 + 3);
    // Its days are up while Tavora runs on: the next snapshot prunes again.
    const end = new Date(at(2026, 10, 4).getTime() + SWEEP_HOLD_DAYS * 24 * 60 * 60_000);
    await backupData({ userData: dir, now: end, keep: 3 });
    expect(await list("backups")).toEqual(["2026-10-11", "2026-10-12", dayName(end), `${KEPT_BEFORE_HOLD}2026-10-03`].sort());
    expect(await lastBackupAt(dir)).not.toBeNull();
  });

  it("spares the day a hold keeps when its rename hasn't worked yet", async () => {
    await write("library.json", '{"version":1,"games":{}}');
    for (let d = 1; d <= 3; d++) await backupData({ userData: dir, now: at(2026, 10, d) });
    await write("sweep-hold.json", JSON.stringify({ version: 2, since: at(2026, 9, 1).toISOString(), backup: "2026-10-01", lost: true, workspaces: ["old"], panels: [] }));
    await backupData({ userData: dir, now: at(2026, 10, 4), keep: 1 });
    expect(await list("backups")).toEqual(["2026-10-01", "2026-10-04"]);
    expect(await pruneBackups(backupsDir(dir), 1, ["2026-10-01"])).toEqual([]);
  });

  it("leaves out pictures when the data is too big, and skips entirely when even that is", async () => {
    await seed();
    await write("game-icons/big.png", "x".repeat(2000));
    const small = await backupData({ userData: dir, now: at(2026, 10, 1), maxBytes: 1000 });
    expect(small).toMatchObject({ status: "made", withPictures: false });
    expect(await list("backups/2026-10-01")).toEqual(["game-overlays.json", "hotkeys.json", "library.json", "module-data", "overlays.json", "panel-state", "profile.json", "workspace.json"]);
    expect(await backupData({ userData: dir, now: at(2026, 10, 2), maxBytes: 10 })).toEqual({ status: "too-big" });
    expect(await list("backups")).toEqual(["2026-10-01"]);
  });

  it("leaves links out, counting none, instead of following them round and round", async () => {
    await seed();
    await write("profile/big.png", "x".repeat(400));
    // A junction on Windows needs no Developer Mode a symlink would; Node's lstat sees either as a link.
    await symlink(path.join(dir, "profile"), path.join(dir, "profile", "loop"), process.platform === "win32" ? "junction" : "dir");
    const lines: string[] = [];
    // Followed, the loop counts big.png once per level until the system gives up (dozens of levels): far over 2000.
    const result = await backupData({ userData: dir, now: at(2026, 10, 1), maxBytes: 2000, log: (line) => lines.push(line) });
    expect(result).toMatchObject({ status: "made", withPictures: true });
    expect(await readFile(path.join(dir, "backups/2026-10-01/profile/big.png"), "utf8")).toHaveLength(400);
    expect(await list("backups/2026-10-01/profile")).toEqual(["avatar.png", "big.png"]);
    expect(lines).toContain(`backup leaves out the link ${path.join(dir, "profile", "loop")}`);
  });

  it("backs up the pictures folder wherever it is, but only the modules' own folders in it", async () => {
    await seed();
    await write("Pictures/Tavora/official/tavora.notes/poe2/fedcba9876543210fedcba9876543210.png", "moved");
    await write("Pictures/Tavora/my holiday.jpg", "not Tavora's");
    await backupData({ userData: dir, moduleFiles: path.join(dir, "Pictures", "Tavora"), now: at(2026, 10, 15) });
    expect(await list("backups/2026-10-15/module-blobs")).toEqual(["official"]);
    expect(await readFile(path.join(dir, "backups/2026-10-15/module-blobs/official/tavora.notes/poe2/fedcba9876543210fedcba9876543210.png"), "utf8")).toBe("moved");
  });

  it("cleans up an interrupted snapshot instead of keeping a half one", async () => {
    await seed();
    await mkdir(path.join(dir, "backups", "2026-10-14.partial"), { recursive: true });
    await backupData({ userData: dir, now: at(2026, 10, 15) });
    expect(await list("backups")).toEqual(["2026-10-15"]);
  });
});

describe("backupDueOnQuit", () => {
  it("is due with no snapshot, or when the newest day's is older than the interval", async () => {
    const now = new Date(2026, 9, 15, 20).getTime();
    expect(await lastBackupAt(dir)).toBeNull();
    expect(await backupDueOnQuit(dir, now)).toBe(true);
    const day = (name: string, time: number) => mkdir(path.join(dir, "backups", name), { recursive: true }).then(() => utimes(path.join(dir, "backups", name), time / 1000, time / 1000));
    await day("2026-10-14", now - BACKUP_ON_QUIT_AFTER_MS + 60_000);
    // Leftovers and other folders don't count.
    await mkdir(path.join(dir, "backups", "2026-10-15.ab12.partial"));
    await mkdir(path.join(dir, "backups", "before-workspaces"));
    expect(await backupDueOnQuit(dir, now)).toBe(false);
    expect(await backupDueOnQuit(dir, now + 120_000)).toBe(true);
    // The newest day decides, not the newest folder change.
    await day("2026-10-13", now);
    expect(await backupDueOnQuit(dir, now + 120_000)).toBe(true);
  });
});

describe("pruneBackups and dayName", () => {
  it("only touches day folders and partial leftovers", async () => {
    await mkdir(path.join(dir, "keep-me"), { recursive: true });
    await mkdir(path.join(dir, "2026-10-01"));
    await mkdir(path.join(dir, "2026-10-02"));
    await mkdir(path.join(dir, "2026-10-03.partial"));
    expect(await pruneBackups(dir, 1)).toEqual(["2026-10-01", "2026-10-03.partial"]);
    expect(await list()).toEqual(["2026-10-02", "keep-me"]);
    expect(await pruneBackups(path.join(dir, "missing"), 7)).toEqual([]);
  });

  it("names the extra files as their stores do", () => {
    expect(MORE_DATA_FILES).toEqual([HOTKEYS_FILE, GAME_OVERLAYS_FILE, OVERLAYS_FILE]);
  });

  it("names the day by local date with two digits", () => {
    expect(dayName(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
    expect(backupsDir("/data")).toBe(path.join("/data", "backups"));
  });
});
