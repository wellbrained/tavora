import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { deleteModuleData, deleteModuleDataOf, listModuleData, migrateModuleData, modulePartition, orphanedPartitions, holdLeftovers, holdPruning, partitionsOf, partitionWorkspace, queueLocalDataMove, SWEEP_HOLD_DAYS, SWEEP_HOLD_FILE, type HoldBackups } from "./module-data";
import { holdBackups, KEPT_BEFORE_HOLD } from "./backup";
import { IconError, imageType, importIcon, MAX_ICON_BYTES } from "./icons";
import { initialBounds } from "./window-state";

// writeFileAtomic flushes every file to the disk (fsync). That is the point in the app, but on a busy CI disk one flush
// takes seconds, and these tests write several files each. They check what is kept, not that a power cut is survived
// so the flush is skipped here.
vi.mock("node:fs/promises", async (original) => {
  const actual = await original<typeof import("node:fs/promises")>();
  return {
    ...actual,
    open: (async (...args: Parameters<typeof actual.open>) => {
      const handle = await actual.open(...args);
      handle.sync = async () => undefined;
      return handle;
    }) as typeof actual.open,
  };
});

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

async function tempDir() {
  return mkdtemp(path.join(tmpdir(), "tavora-files-"));
}

describe("deleteModuleData", () => {
  it("deletes one workspace's data for every module of every owner and keeps other workspaces", async () => {
    const userData = await tempDir();
    const modules = ["local/local.a", "local/local.b", "official/tavora.notes", "0123456789abcdef0123456789abcdef/local.a"];
    for (const module of modules) {
      for (const game of ["poe2", "satisfactory"]) {
        await mkdir(path.join(userData, "module-data", module, game), { recursive: true });
        await writeFile(path.join(userData, "module-data", module, game, "storage.json"), "{}");
      }
    }
    await deleteModuleData(userData, "poe2");
    for (const module of modules) {
      expect(await readdir(path.join(userData, "module-data", module))).toEqual(["satisfactory"]);
    }
  });

  it("deletes the files modules keep for the workspace too", async () => {
    const userData = await tempDir();
    for (const game of ["poe2", "satisfactory"]) {
      await mkdir(path.join(userData, "module-blobs", "local", "local.a", game), { recursive: true });
      await writeFile(path.join(userData, "module-blobs", "local", "local.a", game, "0".repeat(32) + ".png"), "x");
    }
    await deleteModuleData(userData, "poe2");
    expect(await readdir(path.join(userData, "module-blobs", "local", "local.a"))).toEqual(["satisfactory"]);
    // A folder moved elsewhere is cleaned the same way.
    const elsewhere = await tempDir();
    await mkdir(path.join(elsewhere, "local", "local.a", "poe2"), { recursive: true });
    await deleteModuleData(userData, "poe2", elsewhere);
    expect(await readdir(path.join(elsewhere, "local", "local.a"))).toEqual([]);
  });

  it("leaves the user's own folders in the files folder alone, also ones named like the workspace", async () => {
    const userData = await tempDir();
    const blob = "0".repeat(32) + ".png";
    // The user's own pictures, saved next to Tavora's (Pictures\Tavora). Each in a folder of its own, as Windows names
    // are case-insensitive and some of these would be one folder there.
    const own = [
      ["Screenshots", "2025", "Valheim"],
      ["Screenshots", "2025", "valheim"],
      ["Builds", "valheim"],
      // An owner and a module id, but in another case: not a folder Tavora made.
      ["Local", "local.a", "valheim"],
      ["local", "Local.A", "valheim"],
      ["local", "local.a", "Valheim"],
    ];
    for (const segments of own) {
      const pictures = await tempDir();
      await mkdir(path.join(pictures, ...segments), { recursive: true });
      await writeFile(path.join(pictures, ...segments, "base.png"), "mine");
      // Tavora's own folder for the workspace goes.
      await mkdir(path.join(pictures, "official", "tavora.notes", "valheim"), { recursive: true });
      await writeFile(path.join(pictures, "official", "tavora.notes", "valheim", blob), "x");
      await deleteModuleData(userData, "valheim", pictures);
      expect(existsSync(path.join(pictures, ...segments, "base.png"))).toBe(true);
      expect(await readdir(path.join(pictures, "official", "tavora.notes"))).toEqual([]);
    }
  });

  it("never follows a link or junction out of the files folder", async () => {
    const userData = await tempDir();
    const pictures = await tempDir();
    const outside = await tempDir();
    await mkdir(path.join(outside, "valheim"), { recursive: true });
    await writeFile(path.join(outside, "valheim", "0".repeat(32) + ".png"), "mine");
    await mkdir(path.join(pictures, "local"), { recursive: true });
    await symlink(outside, path.join(pictures, "local", "local.a"), "junction");
    await deleteModuleData(userData, "valheim", pictures);
    expect(existsSync(path.join(outside, "valheim", "0".repeat(32) + ".png"))).toBe(true);
  });

  it("sends Tavora's folder for the workspace to the Recycle Bin, and deletes only its own files when that can't be done", async () => {
    const userData = await tempDir();
    const pictures = await tempDir();
    const blob = "0".repeat(32) + ".png";
    const dir = path.join(pictures, "official", "tavora.notes", "valheim");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, blob), "x");
    const trashed: string[] = [];
    await deleteModuleData(userData, "valheim", pictures, async (folder) => {
      trashed.push(folder);
      await rm(folder, { recursive: true });
    });
    expect(trashed).toEqual([dir]);
    expect(existsSync(dir)).toBe(false);

    // No Recycle Bin: Tavora's files go, and what the user put in there with them stays.
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, blob), "x");
    await writeFile(path.join(dir, "my notes.txt"), "mine");
    await deleteModuleData(userData, "valheim", pictures, async () => {
      throw new Error("no recycle bin");
    });
    expect(await readdir(dir)).toEqual(["my notes.txt"]);
  });

  it("does nothing without module data and refuses unsafe ids", async () => {
    const userData = await tempDir();
    await expect(deleteModuleData(userData, "poe2")).resolves.toBeUndefined();
    await expect(deleteModuleData(userData, "../x")).rejects.toThrow();
  });
});

describe("orphanedPartitions", () => {
  it("finds module and Browser partitions of workspaces that are gone", async () => {
    const userData = await tempDir();
    // Windows forbids colons in directory names; Electron escapes them there.
    const rawPartition = process.platform === "win32" ? [] : ["module:local.example.b@gone-game"];
    const names = [
      "module%3Alocal.example.a%40poe2",
      "module%3alocal.example.a%40gone-game",
      "module%3Alocal%3Alocal.example.a@poe2",
      "module%3Alocal%3Alocal.example.a@gone-game",
      ...rawPartition,
      "browser%40poe2",
      "browser%40gone-game",
      // The Browser's sign-ins shared by every workspace belong to no workspace and stay.
      "browser",
      "something-else",
    ];
    for (const name of names) await mkdir(path.join(userData, "Partitions", name), { recursive: true });
    const found = await orphanedPartitions(userData, new Set(["poe2"]));
    expect(found.map((dir) => path.basename(dir)).sort()).toEqual([
      "browser%40gone-game",
      "module%3Alocal%3Alocal.example.a@gone-game",
      "module%3alocal.example.a%40gone-game",
      ...rawPartition,
    ]);
    expect(await orphanedPartitions(await tempDir(), new Set())).toEqual([]);
  });
});

describe("partitionsOf", () => {
  it("finds only the partitions of the workspaces named", async () => {
    const userData = await tempDir();
    for (const name of ["module%3Alocal%3Alocal.example.a@poe2", "browser%40poe2", "browser%40kept", "module%3Alocal%3Alocal.example.a@kept", "browser"]) {
      await mkdir(path.join(userData, "Partitions", name), { recursive: true });
    }
    expect((await partitionsOf(userData, ["poe2"])).map((dir) => path.basename(dir)).sort()).toEqual(["browser%40poe2", "module%3Alocal%3Alocal.example.a@poe2"]);
    expect(await partitionsOf(userData, [])).toEqual([]);
  });
});

describe("holdLeftovers", () => {
  const set = (...ids: string[]) => new Set(ids);
  const leftovers = (workspaces: string[], panels: string[] = []) => ({ workspaces: set(...workspaces), panels: set(...panels) });
  const held = async (userData: string) => (await readdir(userData)).includes(SWEEP_HOLD_FILE);

  it("keeps nothing when the files were read and nothing was held", async () => {
    const userData = await tempDir();
    expect((await holdLeftovers(userData, true, leftovers(["gone"], ["p1"]))).keep).toEqual(leftovers([]));
    expect(await held(userData)).toBe(false);
  });

  it("keeps what a lost library or workspace file may have listed, at later starts too, and sweeps the rest", async () => {
    const userData = await tempDir();
    // A fresh install: nothing left over, nothing held.
    expect((await holdLeftovers(userData, false, leftovers([]))).keep).toEqual(leftovers([]));
    expect(await held(userData)).toBe(false);
    // The library was set aside: everything left over is kept.
    expect((await holdLeftovers(userData, false, leftovers(["old-a", "old-b"], ["p1", "p2"]))).keep).toEqual(leftovers(["old-a", "old-b"], ["p1", "p2"]));
    expect(await held(userData)).toBe(true);
    // The next start reads its new library: the held ones stay kept, a workspace deleted since is swept.
    expect((await holdLeftovers(userData, true, leftovers(["old-a", "old-b", "deleted-since"], ["p1", "p2", "p3"]))).keep).toEqual(leftovers(["old-a", "old-b"], ["p1", "p2"]));
    // The user brought the library back: none is left over, so the hold goes.
    expect((await holdLeftovers(userData, true, leftovers([]))).keep).toEqual(leftovers([]));
    expect(await held(userData)).toBe(false);
    expect((await holdLeftovers(userData, true, leftovers(["gone"]))).keep).toEqual(leftovers([]));
  });

  it("sets a damaged hold file aside, keeps everything this start and clears the fresh hold later", async () => {
    const userData = await tempDir();
    await writeFile(path.join(userData, SWEEP_HOLD_FILE), "{not json");
    expect((await holdLeftovers(userData, true, leftovers(["a"], ["p"]))).keep).toEqual(leftovers(["a"], ["p"]));
    expect((await readdir(userData)).some((name) => name.startsWith(`${SWEEP_HOLD_FILE}.corrupt-`))).toBe(true);
    expect(JSON.parse(await readFile(path.join(userData, SWEEP_HOLD_FILE), "utf8"))).toMatchObject({ version: 2, workspaces: ["a"], panels: ["p"] });
    expect((await holdLeftovers(userData, true, leftovers([]))).keep).toEqual(leftovers([]));
    expect(await held(userData)).toBe(false);
  });

  it("copies a newer Tavora's hold file aside and keeps everything this start", async () => {
    const userData = await tempDir();
    await writeFile(path.join(userData, SWEEP_HOLD_FILE), JSON.stringify({ version: 3, workspaces: [], panels: [] }));
    expect((await holdLeftovers(userData, true, leftovers(["a"]))).keep).toEqual(leftovers(["a"]));
    expect((await readdir(userData)).some((name) => name.startsWith(`${SWEEP_HOLD_FILE}.from-version-3`))).toBe(true);
  });

  describe("its days", () => {
    const DAY_MS = 24 * 60 * 60_000;
    const T0 = Date.UTC(2026, 11, 10, 12);
    const day = (n: number) => new Date(T0 + n * DAY_MS);
    const hold = async (userData: string) => JSON.parse(await readFile(path.join(userData, SWEEP_HOLD_FILE), "utf8")) as { version: number; since: string; backup: string | null };

    it("notes when it began and ends after its days: the next start sweeps what it held, and says so once", async () => {
      const userData = await tempDir();
      const lost = leftovers(["old"], ["p"]);
      expect(await holdLeftovers(userData, false, lost, { now: day(0) })).toEqual({ keep: lost, news: "started" });
      expect(await hold(userData)).toMatchObject({ version: 2, since: day(0).toISOString() });
      expect(await holdLeftovers(userData, true, lost, { now: day(SWEEP_HOLD_DAYS - 1) })).toEqual({ keep: lost, news: null });
      expect(await holdLeftovers(userData, true, lost, { now: day(SWEEP_HOLD_DAYS) })).toEqual({ keep: leftovers([]), news: "ended-without-backup" });
      expect(await held(userData)).toBe(false);
      expect(await holdLeftovers(userData, true, lost, { now: day(SWEEP_HOLD_DAYS + 1) })).toEqual({ keep: leftovers([]), news: null });
    });

    it("ends quietly once nothing it held is left over (the user restored the list)", async () => {
      const userData = await tempDir();
      await holdLeftovers(userData, false, leftovers(["old"]), { now: day(0) });
      expect(await holdLeftovers(userData, true, leftovers([]), { now: day(3) })).toEqual({ keep: leftovers([]), news: null });
      expect(await held(userData)).toBe(false);
    });

    it("begins its days again at every start that keeps everything", async () => {
      const userData = await tempDir();
      await holdLeftovers(userData, false, leftovers(["old"]), { now: day(0) });
      // Lost again on day 20: what that start finds is kept the whole time too, and so is the rest.
      expect(await holdLeftovers(userData, false, leftovers(["old", "newer"]), { now: day(20) })).toEqual({ keep: leftovers(["old", "newer"]), news: "started" });
      expect((await holdLeftovers(userData, true, leftovers(["old", "newer"]), { now: day(35) })).keep).toEqual(leftovers(["old", "newer"]));
      expect(await holdLeftovers(userData, true, leftovers(["old", "newer"]), { now: day(50) })).toEqual({ keep: leftovers([]), news: "ended-without-backup" });
    });

    it("an older hold without a date begins its days at the first start that reads it, never at once", async () => {
      const userData = await tempDir();
      await writeFile(path.join(userData, SWEEP_HOLD_FILE), JSON.stringify({ version: 1, workspaces: ["old"], panels: [] }));
      expect(await holdLeftovers(userData, true, leftovers(["old", "gone"]), { now: day(400) })).toEqual({ keep: leftovers(["old"]), news: null });
      expect(await hold(userData)).toMatchObject({ version: 2, since: day(400).toISOString() });
      expect((await holdLeftovers(userData, true, leftovers(["old"]), { now: day(429) })).keep).toEqual(leftovers(["old"]));
      expect((await holdLeftovers(userData, true, leftovers(["old"]), { now: day(430) })).keep).toEqual(leftovers([]));
    });

    it("a hold dated ahead of now (the clock was set back) begins its days now instead of lasting for good", async () => {
      const userData = await tempDir();
      await holdLeftovers(userData, false, leftovers(["old"]), { now: day(1000) });
      expect((await holdLeftovers(userData, true, leftovers(["old"]), { now: day(0) })).keep).toEqual(leftovers(["old"]));
      expect(await hold(userData)).toMatchObject({ since: day(0).toISOString() });
      expect((await holdLeftovers(userData, true, leftovers(["old"]), { now: day(SWEEP_HOLD_DAYS) })).keep).toEqual(leftovers([]));
    });

    it("never ends while the cloud copy's data is held, and says nothing of its own then", async () => {
      const userData = await tempDir();
      await holdLeftovers(userData, false, leftovers(["old"]), { now: day(0) });
      expect(await holdLeftovers(userData, true, leftovers(["old", "other"]), { now: day(40), dataHeld: true })).toEqual({ keep: leftovers(["old", "other"]), news: null });
      // A start with the data held and none before it holds too, quietly.
      const fresh = await tempDir();
      expect(await holdLeftovers(fresh, true, leftovers(["x"]), { now: day(0), dataHeld: true })).toEqual({ keep: leftovers(["x"]), news: null });
      // Its days run from the last start that held the data.
      expect((await holdLeftovers(userData, true, leftovers(["old", "other"]), { now: day(69) })).keep).toEqual(leftovers(["old", "other"]));
      expect(await holdLeftovers(userData, true, leftovers(["old", "other"]), { now: day(70) })).toEqual({ keep: leftovers([]), news: "ended-without-backup" });
    });

    it("a damaged hold file starts a fresh hold dated now", async () => {
      const userData = await tempDir();
      await writeFile(path.join(userData, SWEEP_HOLD_FILE), JSON.stringify({ version: 2, since: day(0).toISOString(), workspaces: "broken" }));
      expect(await holdLeftovers(userData, true, leftovers(["a"]), { now: day(45) })).toEqual({ keep: leftovers(["a"]), news: null });
      expect(await hold(userData)).toMatchObject({ since: day(45).toISOString(), backup: null });
    });

    it("a newer Tavora's hold starts a fresh one dated now", async () => {
      const userData = await tempDir();
      await writeFile(path.join(userData, SWEEP_HOLD_FILE), JSON.stringify({ version: 3, since: day(0).toISOString(), workspaces: ["a"], panels: [] }));
      expect((await holdLeftovers(userData, true, leftovers(["a", "b"]), { now: day(45) })).keep).toEqual(leftovers(["a", "b"]));
      expect(await hold(userData)).toMatchObject({ version: 2, since: day(45).toISOString() });
    });

    it("whether the daily backups are pruned, and which day they spare", async () => {
      const userData = await tempDir();
      expect(await holdPruning(userData, day(0))).toEqual({ prune: true, spare: null });
      await holdLeftovers(userData, false, leftovers(["old"]), { now: day(0) });
      expect((await holdPruning(userData, day(SWEEP_HOLD_DAYS - 1))).prune).toBe(false);
      // Tavora ran on past the days without a start: pruning comes back anyway.
      expect((await holdPruning(userData, day(SWEEP_HOLD_DAYS))).prune).toBe(true);
      await writeFile(path.join(userData, SWEEP_HOLD_FILE), JSON.stringify({ version: 2, since: day(0).toISOString(), backup: "2026-12-09", lost: true, workspaces: ["old"], panels: [] }));
      expect(await holdPruning(userData, day(SWEEP_HOLD_DAYS))).toEqual({ prune: true, spare: "2026-12-09" });
      for (const text of [JSON.stringify({ version: 1, workspaces: [], panels: [] }), JSON.stringify({ version: 3, since: day(0).toISOString() }), "{not json"]) {
        await writeFile(path.join(userData, SWEEP_HOLD_FILE), text);
        expect((await holdPruning(userData, day(400))).prune).toBe(false);
      }
    });

    it("ends after its days even while the lost file stays missing, holding again only what is new", async () => {
      const userData = await tempDir();
      await holdLeftovers(userData, false, leftovers(["old"], ["p"]), { now: day(0) });
      // Still missing at every start: nothing new, so the days aren't begun again.
      expect(await holdLeftovers(userData, false, leftovers(["old"], ["p"]), { now: day(10) })).toEqual({ keep: leftovers(["old"], ["p"]), news: null });
      expect(await holdLeftovers(userData, false, leftovers(["old", "new"], ["p"]), { now: day(SWEEP_HOLD_DAYS) })).toEqual({ keep: leftovers(["new"]), news: "started" });
      expect(await hold(userData)).toMatchObject({ since: day(SWEEP_HOLD_DAYS).toISOString() });
      expect(await holdLeftovers(userData, false, leftovers(["new"]), { now: day(2 * SWEEP_HOLD_DAYS) })).toEqual({ keep: leftovers([]), news: "ended-without-backup" });
      expect(await held(userData)).toBe(false);
    });

    it("a date a little ahead stays (the clock may run behind for now); one more than the days ahead begins again", async () => {
      const userData = await tempDir();
      await holdLeftovers(userData, false, leftovers(["old"]), { now: day(10) });
      expect((await holdLeftovers(userData, true, leftovers(["old"]), { now: day(0) })).keep).toEqual(leftovers(["old"]));
      expect(await hold(userData)).toMatchObject({ since: day(10).toISOString() });
      expect((await holdLeftovers(userData, true, leftovers(["old"]), { now: day(10 + SWEEP_HOLD_DAYS) })).keep).toEqual(leftovers([]));
    });

    it("a hold the cloud copy began tells nothing and keeps no backup, also when it ends", async () => {
      const userData = await tempDir();
      const backups: HoldBackups = { newest: async () => "2026-12-09", listing: async () => "2026-12-08", keep: async () => undefined };
      expect(await holdLeftovers(userData, true, leftovers(["x"]), { now: day(0), dataHeld: true, backups })).toEqual({ keep: leftovers(["x"]), news: null });
      expect(await hold(userData)).toMatchObject({ backup: null, lost: false });
      expect(await holdLeftovers(userData, true, leftovers(["x"]), { now: day(SWEEP_HOLD_DAYS), backups })).toEqual({ keep: leftovers([]), news: null });
    });
  });

  describe("the backup from before it", () => {
    it("is kept for a lost file while the cloud copy holds the data too, which asks on its own", async () => {
      const userData = await tempDir();
      const kept: string[] = [];
      const backups: HoldBackups = { newest: async () => "2026-12-09", listing: async () => null, keep: async (name) => void kept.push(name) };
      const start = new Date(Date.UTC(2026, 11, 10, 12));
      expect(await holdLeftovers(userData, false, leftovers(["old"]), { now: start, dataHeld: true, backups })).toEqual({ keep: leftovers(["old"]), news: null });
      expect(kept).toEqual(["2026-12-09"]);
      const end = new Date(start.getTime() + SWEEP_HOLD_DAYS * 24 * 60 * 60_000);
      expect((await holdLeftovers(userData, true, leftovers(["old"]), { now: end, backups })).news).toBe("ended");
    });

    it("stays noted when it still can't be kept as the hold ends, sparing that day from pruning until it is", async () => {
      const userData = await tempDir();
      let fail = true;
      const backups: HoldBackups = {
        newest: async () => "2026-12-09",
        listing: async () => null,
        keep: async () => {
          if (fail) throw new Error("busy");
        },
      };
      const start = new Date(Date.UTC(2026, 11, 10, 12));
      const end = new Date(start.getTime() + SWEEP_HOLD_DAYS * 24 * 60 * 60_000);
      await holdLeftovers(userData, false, leftovers(["old"]), { now: start, backups });
      expect(await holdLeftovers(userData, true, leftovers(["old"]), { now: end, backups })).toEqual({ keep: leftovers([]), news: "ended" });
      expect(await holdPruning(userData, end)).toEqual({ prune: true, spare: "2026-12-09" });
      fail = false;
      expect((await holdLeftovers(userData, true, leftovers([]), { now: end, backups })).keep).toEqual(leftovers([]));
      expect(await held(userData)).toBe(false);
    });

    const at = (iso: string) => new Date(`${iso}T12:00:00`);
    async function withBackups(days: Record<string, Record<string, string>>) {
      const userData = await tempDir();
      for (const [name, files] of Object.entries(days)) {
        await mkdir(path.join(userData, "backups", name), { recursive: true });
        for (const [file, text] of Object.entries(files)) await writeFile(path.join(userData, "backups", name, file), text);
      }
      return userData;
    }
    const names = async (userData: string) => (await readdir(path.join(userData, "backups"))).sort();

    it("a hold that begins keeps the newest daily backup for good, once", async () => {
      const userData = await withBackups({ "2026-12-08": {}, "2026-12-09": {} });
      await holdLeftovers(userData, false, leftovers(["old"]), { now: at("2026-12-10"), backups: holdBackups(userData) });
      expect(await names(userData)).toEqual(["2026-12-08", `${KEPT_BEFORE_HOLD}2026-12-09`]);
      // Later starts mark no other: today's new snapshot is from after the loss.
      await mkdir(path.join(userData, "backups", "2026-12-10"));
      await holdLeftovers(userData, true, leftovers(["old"]), { now: at("2026-12-11"), backups: holdBackups(userData) });
      // Nor does a start that keeps everything again while it runs.
      await holdLeftovers(userData, false, leftovers(["old"]), { now: at("2026-12-12"), backups: holdBackups(userData) });
      expect(await names(userData)).toEqual(["2026-12-08", "2026-12-10", `${KEPT_BEFORE_HOLD}2026-12-09`]);
    });

    it("keeps nothing when no hold is written, or when there is no backup yet", async () => {
      const userData = await withBackups({ "2026-12-09": {} });
      await holdLeftovers(userData, false, leftovers([]), { now: at("2026-12-10"), backups: holdBackups(userData) });
      expect(await names(userData)).toEqual(["2026-12-09"]);
      const empty = await tempDir();
      expect((await holdLeftovers(empty, false, leftovers(["old"]), { now: at("2026-12-10"), backups: holdBackups(empty) })).keep).toEqual(leftovers(["old"]));
    });

    it("an older hold without a date finds it by the held ids its saved lists name", async () => {
      const userData = await withBackups({
        "2026-11-19": { "library.json": '{"workspaces":{"x":{}}}', "workspace.json": '{"workspaces":{"x":{"instances":[{"instanceId":"Panel-1"}]}}}' },
        "2026-11-20": { "library.json": '{"workspaces":{"old":{}}}' },
        // After the loss: the new library lists only a fresh workspace, while its workspace file keeps the lost ones aside.
        "2026-11-21": { "library.json": '{"workspaces":{"fresh":{}}}', "workspace.json": '{"workspaces":{"old":{"instances":[{"instanceId":"Panel-1"}]}}}' },
        "2026-11-22": { "library.json": "{damaged" },
      });
      await writeFile(path.join(userData, SWEEP_HOLD_FILE), JSON.stringify({ version: 1, workspaces: ["old"], panels: ["panel-1"] }));
      await holdLeftovers(userData, true, leftovers(["old"], ["panel-1"]), { now: at("2026-12-10"), backups: holdBackups(userData) });
      expect(await names(userData)).toEqual(["2026-11-19", "2026-11-21", "2026-11-22", `${KEPT_BEFORE_HOLD}2026-11-20`]);
    });

    it("finds a panel by the workspace the snapshot's library lists, and looks again at later starts", async () => {
      const userData = await withBackups({ "2026-11-21": { "library.json": '{"workspaces":{"fresh":{}}}' } });
      await writeFile(path.join(userData, SWEEP_HOLD_FILE), JSON.stringify({ version: 1, workspaces: [], panels: ["panel-1"] }));
      await holdLeftovers(userData, true, leftovers([], ["panel-1"]), { now: at("2026-12-10"), backups: holdBackups(userData) });
      expect(await names(userData)).toEqual(["2026-11-21"]);
      // The backups folder couldn't be read at that start: the next one finds it.
      await mkdir(path.join(userData, "backups", "2026-11-19"));
      await writeFile(path.join(userData, "backups", "2026-11-19", "library.json"), '{"workspaces":{"x":{}}}');
      await writeFile(path.join(userData, "backups", "2026-11-19", "workspace.json"), '{"workspaces":{"x":{"instances":[{"instanceId":"Panel-1"}]}}}');
      await holdLeftovers(userData, true, leftovers([], ["panel-1"]), { now: at("2026-12-11"), backups: holdBackups(userData) });
      expect(await names(userData)).toEqual(["2026-11-21", `${KEPT_BEFORE_HOLD}2026-11-19`]);
    });

    it("a new hold keeps the snapshot that still lists what it holds over a newer one with the damaged file", async () => {
      const userData = await withBackups({ "2026-12-08": { "library.json": '{"workspaces":{"old":{}}}' }, "2026-12-09": { "library.json": "{damaged" } });
      await holdLeftovers(userData, false, leftovers(["old"]), { now: at("2026-12-10"), backups: holdBackups(userData) });
      expect(await names(userData)).toEqual(["2026-12-09", `${KEPT_BEFORE_HOLD}2026-12-08`]);
    });

    it("tries again at the next start when keeping it failed", async () => {
      const userData = await tempDir();
      const kept: string[] = [];
      let fail = true;
      const backups: HoldBackups = {
        newest: async () => "2026-12-09",
        listing: async () => null,
        keep: async (name) => {
          if (fail) throw new Error("busy");
          kept.push(name);
        },
      };
      const lines: string[] = [];
      await holdLeftovers(userData, false, leftovers(["old"]), { now: at("2026-12-10"), backups, log: (line) => lines.push(line) });
      expect(lines.join()).toContain("2026-12-09");
      fail = false;
      await holdLeftovers(userData, true, leftovers(["old"]), { now: at("2026-12-11"), backups: { ...backups, newest: async () => "2026-12-10" } });
      expect(kept).toEqual(["2026-12-09"]);
    });
  });

  it("reads a partition's workspace", () => {
    expect(partitionWorkspace(path.join("x", "browser%40poe2"))).toBe("poe2");
    expect(partitionWorkspace("module%3Alocal%3Alocal.example.a@Poe2")).toBe("poe2");
    expect(partitionWorkspace("browser")).toBeNull();
  });
});

describe("icons", () => {
  it("recognises images by content", () => {
    expect(imageType(PNG)).toBe("png");
    expect(imageType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpg");
    expect(imageType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("webp");
    expect(imageType(new TextEncoder().encode("<svg xmlns="))).toBeNull();
  });

  it("copies a valid image under a fresh name and refuses anything else", async () => {
    const dir = await tempDir();
    const source = path.join(dir, "picked.PNG");
    await writeFile(source, PNG);
    const file = await importIcon(path.join(dir, "icons"), "poe2", source);
    expect(file).toMatch(/^poe2-[0-9a-f]{8}\.png$/);
    expect(new Uint8Array(await readFile(path.join(dir, "icons", file)))).toEqual(PNG);

    const fake = path.join(dir, "fake.png");
    await writeFile(fake, "<svg/>");
    await expect(importIcon(dir, "poe2", fake)).rejects.toThrow(IconError);
    const big = path.join(dir, "big.png");
    await writeFile(big, new Uint8Array(MAX_ICON_BYTES + 1));
    await expect(importIcon(dir, "poe2", big)).rejects.toThrow("2 MB");
  });
});

describe("initialBounds", () => {
  const primary = { x: 0, y: 0, width: 1920, height: 1040 };
  const second = { x: 1920, y: 0, width: 2560, height: 1400 };

  it("reuses saved bounds on a connected display", () => {
    const saved = { bounds: { x: 2000, y: 100, width: 1200, height: 900 }, maximized: true };
    expect(initialBounds(saved, [primary, second], primary)).toEqual(saved);
  });

  it("centres on the primary display when the saved display is gone", () => {
    const saved = { bounds: { x: 2000, y: 100, width: 1200, height: 900 }, maximized: false };
    expect(initialBounds(saved, [primary], primary)).toEqual({
      bounds: { x: 320, y: 120, width: 1280, height: 800 },
      maximized: false,
    });
  });

  it("ignores broken or tiny saved bounds", () => {
    const small = { x: 0, y: 0, width: 1024, height: 600 };
    expect(initialBounds(null, [small], small).bounds).toEqual({ x: 0, y: 0, width: 1024, height: 600 });
    expect(initialBounds({ bounds: { x: 0, y: 0, width: 10, height: 10 } }, [primary], primary).bounds.width).toBe(1280);
    expect(initialBounds({ bounds: { x: "a" } }, [primary], primary).bounds.width).toBe(1280);
  });
});

describe("migrateModuleData", () => {
  it("moves data and browser storage keyed by id alone under its owner", async () => {
    const userData = await tempDir();
    for (const id of ["tavora.notes", "local.me.tracker"]) {
      await mkdir(path.join(userData, "module-data", id, "poe2"), { recursive: true });
      await writeFile(path.join(userData, "module-data", id, "poe2", "storage.json"), id);
      await mkdir(path.join(userData, "Partitions", `module%3A${id}@poe2`, "Local Storage"), { recursive: true });
    }
    await mkdir(path.join(userData, "Partitions", "browser@poe2"), { recursive: true });

    await migrateModuleData(userData);

    expect((await readdir(path.join(userData, "module-data"))).sort()).toEqual(["local", "official"]);
    expect(await readFile(path.join(userData, "module-data", "official", "tavora.notes", "poe2", "storage.json"), "utf8")).toBe("tavora.notes");
    expect(await readFile(path.join(userData, "module-data", "local", "local.me.tracker", "poe2", "storage.json"), "utf8")).toBe("local.me.tracker");
    // The names Electron gives these partitions on disk (checked against Electron 44).
    expect((await readdir(path.join(userData, "Partitions"))).sort()).toEqual([
      "browser@poe2",
      "module%3Alocal%3Alocal.me.tracker@poe2",
      "module%3Aofficial%3Atavora.notes@poe2",
    ]);
    expect(modulePartition("local", "local.me.tracker", "poe2")).toBe("persist:module:local:local.me.tracker@poe2");

    // A second start finds nothing left to move.
    await migrateModuleData(userData);
    expect((await readdir(path.join(userData, "module-data"))).sort()).toEqual(["local", "official"]);
  });

  it("never overwrites data already under an owner", async () => {
    const userData = await tempDir();
    await mkdir(path.join(userData, "module-data", "local.me.tracker", "poe2"), { recursive: true });
    await mkdir(path.join(userData, "module-data", "local", "local.me.tracker", "poe2"), { recursive: true });
    await writeFile(path.join(userData, "module-data", "local", "local.me.tracker", "poe2", "storage.json"), "new");
    const lines: string[] = [];
    await migrateModuleData(userData, (line) => lines.push(line));
    expect(await readFile(path.join(userData, "module-data", "local", "local.me.tracker", "poe2", "storage.json"), "utf8")).toBe("new");
    expect(await readdir(path.join(userData, "module-data", "local.me.tracker"))).toEqual(["poe2"]);
    expect(lines).toHaveLength(1);
  });

  it("moves only Tavora's own folders in the files folder, never the user's", async () => {
    const userData = await tempDir();
    const pictures = await tempDir();
    const blob = "0".repeat(32) + ".png";
    // The user's folders whose names look like module ids.
    await mkdir(path.join(pictures, "game.shots", "valheim"), { recursive: true });
    await writeFile(path.join(pictures, "game.shots", "valheim", "base.png"), "mine");
    await mkdir(path.join(pictures, "v1.2"), { recursive: true });
    await writeFile(path.join(pictures, "v1.2", blob), "mine");
    await mkdir(path.join(pictures, "empty.one"), { recursive: true });
    const outside = await tempDir();
    await mkdir(path.join(outside, "valheim"), { recursive: true });
    await writeFile(path.join(outside, "valheim", blob), "mine");
    await symlink(outside, path.join(pictures, "linked.one"), "junction");
    // Files a module saved before modules had owners.
    await mkdir(path.join(pictures, "local.me.tracker", "valheim"), { recursive: true });
    await writeFile(path.join(pictures, "local.me.tracker", "valheim", blob), "x");

    await migrateModuleData(userData, () => undefined, pictures);

    expect((await readdir(pictures)).sort()).toEqual(["empty.one", "game.shots", "linked.one", "local", "v1.2"]);
    expect(await readdir(path.join(pictures, "local"))).toEqual(["local.me.tracker"]);
    expect(await readFile(path.join(pictures, "game.shots", "valheim", "base.png"), "utf8")).toBe("mine");
  });

  it("does nothing on a fresh data folder", async () => {
    await expect(migrateModuleData(await tempDir())).resolves.toBeUndefined();
  });
});

describe("leftover module data", () => {
  const KEY = "0123456789abcdef0123456789abcdef";

  async function seed(userData: string, owner: string, id: string, game: string, body: string) {
    await mkdir(path.join(userData, "module-data", owner, id, game), { recursive: true });
    await writeFile(path.join(userData, "module-data", owner, id, game, "storage.json"), body);
    await mkdir(path.join(userData, "Partitions", `module%3A${owner}%3A${id}@${game}`), { recursive: true });
  }

  it("moves queued local data only through real folders with exactly those names, never a link or a folder named in another case", async () => {
    const userData = await tempDir();
    const outside = await tempDir();
    await mkdir(path.join(outside, "poe2"), { recursive: true });
    await writeFile(path.join(outside, "poe2", "storage.json"), "not ours");
    // The module's folder is a junction to somewhere else, and a game folder inside another module is one too.
    await mkdir(path.join(userData, "module-data", "local"), { recursive: true });
    await symlink(outside, path.join(userData, "module-data", "local", "wellbrained.tracker"), "junction");
    await mkdir(path.join(userData, "module-data", "local", "wellbrained.other"), { recursive: true });
    await symlink(path.join(outside, "poe2"), path.join(userData, "module-data", "local", "wellbrained.other", "poe2"), "junction");
    // A folder that only matches in another case (Windows treats it as the same folder).
    const cased = await tempDir();
    await mkdir(path.join(cased, "module-data", "Local", "wellbrained.cased", "poe2"), { recursive: true });
    for (const id of ["wellbrained.tracker", "wellbrained.other"]) await queueLocalDataMove(userData, id, KEY);
    await queueLocalDataMove(cased, "wellbrained.cased", KEY);

    await migrateModuleData(userData);
    await migrateModuleData(cased);

    const moved = (id: string, root = userData) => existsSync(path.join(root, "module-data", KEY, id));
    expect([moved("wellbrained.tracker"), moved("wellbrained.other"), moved("wellbrained.cased", cased)]).toEqual([false, false, false]);
    expect(await readFile(path.join(outside, "poe2", "storage.json"), "utf8")).toBe("not ours");
    expect(existsSync(path.join(userData, "module-data", "local", "wellbrained.other", "poe2"))).toBe(true);
  });

  it("lists what each owner's modules saved", async () => {
    const userData = await tempDir();
    await seed(userData, "local", "wellbrained.tracker", "poe2", "l");
    await seed(userData, KEY, "wellbrained.tracker", "poe2", "k");
    const found = await listModuleData(userData);
    expect(found.sort((a, b) => a.owner.localeCompare(b.owner))).toEqual([
      { owner: KEY, moduleId: "wellbrained.tracker" },
      { owner: "local", moduleId: "wellbrained.tracker" },
    ]);
  });

  it("deletes one owner's data now and its browser storage at the next start", async () => {
    const userData = await tempDir();
    await seed(userData, "local", "wellbrained.tracker", "poe2", "l");
    await seed(userData, KEY, "wellbrained.tracker", "poe2", "k");
    expect(await deleteModuleDataOf(userData, "local", "wellbrained.tracker")).toEqual([modulePartition("local", "wellbrained.tracker", "poe2")]);
    expect(await listModuleData(userData)).toEqual([{ owner: KEY, moduleId: "wellbrained.tracker" }]);
    await migrateModuleData(userData);
    expect(await readdir(path.join(userData, "Partitions"))).toEqual([`module%3A${KEY}%3Awellbrained.tracker@poe2`]);
    await expect(deleteModuleDataOf(userData, "..", "wellbrained.tracker")).rejects.toThrow();
  });

  it("deletes a module's files from the files folder only through folders Tavora made, to the Recycle Bin when it can", async () => {
    const userData = await tempDir();
    const pictures = await tempDir();
    const blob = "0".repeat(32) + ".png";
    // Linked to a folder of the user's: left alone.
    const outside = await tempDir();
    await mkdir(path.join(outside, "local.a", "valheim"), { recursive: true });
    await writeFile(path.join(outside, "local.a", "valheim", blob), "mine");
    await symlink(outside, path.join(pictures, "local"), "junction");
    await deleteModuleDataOf(userData, "local", "local.a", pictures);
    expect(existsSync(path.join(outside, "local.a", "valheim", blob))).toBe(true);

    // Tavora's own folder goes to the Recycle Bin; without one, only Tavora's files go.
    const dir = path.join(pictures, "official", "tavora.notes");
    await mkdir(path.join(dir, "valheim"), { recursive: true });
    await writeFile(path.join(dir, "valheim", blob), "x");
    const trashed: string[] = [];
    await deleteModuleDataOf(userData, "official", "tavora.notes", pictures, async (folder) => {
      trashed.push(folder);
      await rm(folder, { recursive: true });
    });
    expect(trashed).toEqual([dir]);
    await mkdir(path.join(dir, "valheim"), { recursive: true });
    await mkdir(path.join(dir, "_app"), { recursive: true });
    await writeFile(path.join(dir, "valheim", blob), "x");
    await writeFile(path.join(dir, "_app", blob), "x");
    await writeFile(path.join(dir, "valheim", "mine.png"), "mine");
    await deleteModuleDataOf(userData, "official", "tavora.notes", pictures);
    expect(await readdir(dir)).toEqual(["valheim"]);
    expect(await readdir(path.join(dir, "valheim"))).toEqual(["mine.png"]);
  });

  it("moves local data to the signed owner at the next start, keeping a workspace the signed module already has", async () => {
    const userData = await tempDir();
    await seed(userData, "local", "wellbrained.tracker", "poe2", "local poe2");
    await seed(userData, "local", "wellbrained.tracker", "satisfactory", "local satisfactory");
    await seed(userData, KEY, "wellbrained.tracker", "satisfactory", "signed satisfactory");
    // The settings shared by every workspace (storage.app) move like a workspace's.
    for (const [folder, body] of [["_app", "local app"], ["not a game", "stays"]] as const) {
      await mkdir(path.join(userData, "module-data", "local", "wellbrained.tracker", folder), { recursive: true });
      await writeFile(path.join(userData, "module-data", "local", "wellbrained.tracker", folder, "storage.json"), body);
    }
    await queueLocalDataMove(userData, "wellbrained.tracker", KEY);
    await expect(queueLocalDataMove(userData, "wellbrained.tracker", "local")).rejects.toThrow();
    await migrateModuleData(userData);

    const read = (owner: string, game: string) => readFile(path.join(userData, "module-data", owner, "wellbrained.tracker", game, "storage.json"), "utf8");
    expect(await read(KEY, "poe2")).toBe("local poe2");
    expect(await read(KEY, "satisfactory")).toBe("signed satisfactory");
    expect(await read("local", "satisfactory")).toBe("local satisfactory");
    expect(await read(KEY, "_app")).toBe("local app");
    expect(await read("local", "not a game")).toBe("stays");
    expect((await readdir(path.join(userData, "Partitions"))).sort()).toEqual([
      `module%3A${KEY}%3Awellbrained.tracker@poe2`,
      `module%3A${KEY}%3Awellbrained.tracker@satisfactory`,
      "module%3Alocal%3Awellbrained.tracker@satisfactory",
    ]);
    // Done once: the queue is empty afterwards.
    expect(await readdir(userData)).not.toContain("module-data-pending.json");
  });
  it("treats a module's files (pictures) like its other data", async () => {
    const userData = await tempDir();
    const blob = (...parts: string[]) => path.join(userData, "module-blobs", ...parts);
    // Named as the host names stored files (blobs.ts).
    const a = "a".repeat(32) + ".png";
    const b = "b".repeat(32) + ".png";
    // Saved before modules had owners.
    await mkdir(blob("tavora.notes", "poe2"), { recursive: true });
    await writeFile(blob("tavora.notes", "poe2", a), "official");
    await mkdir(blob("wellbrained.tracker", "poe2"), { recursive: true });
    await writeFile(blob("wellbrained.tracker", "poe2", b), "local");
    await migrateModuleData(userData);
    expect(await readFile(blob("official", "tavora.notes", "poe2", a), "utf8")).toBe("official");
    expect(await readFile(blob("local", "wellbrained.tracker", "poe2", b), "utf8")).toBe("local");

    // A module with only files left is listed, and its files move with Move.
    expect((await listModuleData(userData)).map((found) => `${found.owner}/${found.moduleId}`).sort()).toEqual(["local/wellbrained.tracker", "official/tavora.notes"]);
    await queueLocalDataMove(userData, "wellbrained.tracker", KEY);
    await migrateModuleData(userData);
    expect(await readFile(blob(KEY, "wellbrained.tracker", "poe2", b), "utf8")).toBe("local");
    expect(await readdir(blob("local"))).toEqual([]);

    // Delete removes them.
    await deleteModuleDataOf(userData, KEY, "wellbrained.tracker");
    expect(await readdir(blob(KEY))).toEqual([]);
  });
});
