import { randomBytes } from "node:crypto";
import { copyFile, cp, lstat, mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { isOwnerId } from "@tavora/module-schema";
import { pathExists } from "./fsutil";
import { FILES_DIR } from "./module-files";
import { DATA_FILES, hasLibrary, LIBRARY_FILE, WORKSPACE_FILE } from "./saved-data";
import { holdPruning, type HoldBackups } from "./module-data";

/** How often a running Tavora looks whether today's snapshot is made yet. */
export const BACKUP_CHECK_MS = 60 * 60_000;
/**
 * Quitting makes today's snapshot only when the newest is older than this: the daily one was missed (a run shorter
 * than its 30 seconds, or one over midnight), and one made a moment ago would be a waste.
 */
export const BACKUP_ON_QUIT_AFTER_MS = 12 * 60 * 60_000;
/** How long quitting waits for that snapshot. One not done by then is left; its `.partial` goes with the next. */
export const BACKUP_ON_QUIT_CAP_MS = 10_000;
/** How many daily snapshots are kept. */
export const BACKUP_KEEP = 7;
/** A snapshot bigger than this leaves out the pictures (they can be fetched or picked again). */
export const BACKUP_MAX_BYTES = 300 * 1024 * 1024;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** With DATA_FILES (saved-data.ts), the user's own data: every module's settings and documents. Also in the cloud copy. */
export const DATA_DIRS = ["module-data"];
/**
 * More of the user's own: the hotkeys (hotkeys.ts), the game overlay setups (game-overlays.ts) and the stream overlay
 * links (overlays.ts), which the cloud copy carries inside module-data (cloud-copy-overlays.ts), and what each panel keeps
 * of its own (panel-state), which it leaves out.
 */
export const MORE_DATA_FILES = ["hotkeys.json", "game-overlays.json", "overlays.json"];
export const MORE_DATA_DIRS = ["panel-state"];
/** Pictures: the user's own images and profile picture, and the pictures modules keep (FILES_DIR, wherever its folder is). Left out of a snapshot that would be too big. */
export const PICTURE_DIRS = ["game-icons", "profile", FILES_DIR];

export function backupsDir(userData: string): string {
  return path.join(userData, "backups");
}

/** Local date as YYYY-MM-DD, the name of a day's snapshot. */
export function dayName(now: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/**
 * How many bytes `target` holds. A link (a symlink, or a junction on Windows) counts nothing and is never followed,
 * as a snapshot leaves it out: a link back up the tree would otherwise be counted over and over.
 */
async function sizeOf(target: string): Promise<number> {
  let info;
  try {
    info = await lstat(target);
  } catch {
    return 0;
  }
  if (info.isSymbolicLink()) return 0;
  if (!info.isDirectory()) return info.size;
  let total = 0;
  for (const name of await readdir(target)) total += await sizeOf(path.join(target, name));
  return total;
}

export interface BackupOptions {
  userData: string;
  /** The folder modules keep pictures in, which may be outside userData; saved in the snapshot as FILES_DIR. */
  moduleFiles?: string;
  now?: Date;
  keep?: number;
  maxBytes?: number;
  log?: (line: string) => void;
}

export type BackupResult =
  | { status: "made"; dir: string; withPictures: boolean }
  | { status: "exists"; dir: string }
  | { status: "nothing" }
  | { status: "too-big" };

/**
 * Copies the user's data into backups/<today>, once a day, and keeps the
 * newest few days. The snapshot is built in a `.partial` folder and renamed
 * when complete, so a crash never leaves a half snapshot that looks whole.
 * Nothing is read through the app's own code, so a bug there cannot spoil it.
 */
export async function backupData(options: BackupOptions): Promise<BackupResult> {
  const target = path.join(backupsDir(options.userData), dayName(options.now ?? new Date()));
  // A second call for the same day while the first is still copying would build in the same folder and wipe its work.
  if (running.has(target)) return { status: "exists", dir: target };
  running.add(target);
  try {
    return await makeBackup(options, target);
  } finally {
    running.delete(target);
  }
}

/** The snapshots being made right now. */
const running = new Set<string>();

async function makeBackup(options: BackupOptions, target: string): Promise<BackupResult> {
  const { userData } = options;
  const log = options.log ?? (() => {});
  const root = path.dirname(target);
  const day = path.basename(target);

  if (!(await hasLibrary(userData))) return { status: "nothing" };
  if (await pathExists(target)) return { status: "exists", dir: target };

  const source = (name: string) => (name === FILES_DIR && options.moduleFiles ? options.moduleFiles : path.join(userData, name));
  // In a folder the user can reach, like Pictures\Tavora, only the modules' own folders are theirs to back up.
  const parts = async (name: string): Promise<string[]> => {
    if (name !== FILES_DIR) return [""];
    const owners = await readdir(source(name)).catch(() => [] as string[]);
    return owners.filter((owner) => isOwnerId(owner));
  };
  const sizeOfDir = async (name: string) => {
    let size = 0;
    for (const part of await parts(name)) size += await sizeOf(path.join(source(name), part));
    return size;
  };
  let dirs = [...DATA_DIRS, ...MORE_DATA_DIRS, ...PICTURE_DIRS];
  let total = 0;
  const files = [...DATA_FILES, ...MORE_DATA_FILES];
  for (const name of files) total += await sizeOf(path.join(userData, name));
  for (const name of dirs) total += await sizeOfDir(name);
  const maxBytes = options.maxBytes ?? BACKUP_MAX_BYTES;
  let withPictures = true;
  if (total > maxBytes) {
    dirs = [...DATA_DIRS, ...MORE_DATA_DIRS];
    withPictures = false;
    total = 0;
    for (const name of files) total += await sizeOf(path.join(userData, name));
    for (const name of dirs) total += await sizeOfDir(name);
    if (total > maxBytes) {
      log(`backup skipped: the data is ${Math.round(total / 1024 / 1024)} MB`);
      return { status: "too-big" };
    }
  }

  const partial = `${target}.${randomBytes(4).toString("hex")}.partial`;
  await mkdir(partial, { recursive: true });
  try {
    for (const name of files) {
      if (await pathExists(path.join(userData, name))) await copyFile(path.join(userData, name), path.join(partial, name));
    }
    for (const name of dirs) {
      for (const part of await parts(name)) {
        const from = path.join(source(name), part);
        // Temp files of a write in progress are not part of the data. Nor are links (symlinks, junctions): Tavora
        // makes none, a link back up the tree would loop, and cp would make a junction a symlink, which Windows lets
        // only Developer Mode or an admin make, failing the whole snapshot.
        const keep = async (file: string) => {
          if (file.endsWith(".tmp")) return false;
          const link = await lstat(file).then((info) => info.isSymbolicLink(), () => false);
          if (link) log(`backup leaves out the link ${file}`);
          return !link;
        };
        if (await pathExists(from)) await cp(from, path.join(partial, name, part), { recursive: true, filter: keep });
      }
    }
    await rename(partial, target);
  } catch (error) {
    await rm(partial, { recursive: true, force: true });
    throw error;
  }

  // While a start holds storage back for a lost library (sweep-hold.json), the older backups may hold the only good copy:
  // none is pruned until the user's data is back or the hold's days are up. The one from just before it is kept for good.
  const hold = await holdPruning(userData, options.now);
  if (hold.prune) await pruneBackups(root, options.keep ?? BACKUP_KEEP, hold.spare === null ? [] : [hold.spare]);
  log(`backup ${day} made${withPictures ? "" : " (without pictures)"}`);
  return { status: "made", dir: target, withPictures };
}

/** When the newest snapshot was made (its folder's last change), or null when there is none. */
export async function lastBackupAt(userData: string): Promise<number | null> {
  const root = backupsDir(userData);
  const newest = (await readdir(root).catch(() => [] as string[])).filter((name) => DAY.test(name)).sort().at(-1);
  if (!newest) return null;
  return (await stat(path.join(root, newest)).catch(() => null))?.mtimeMs ?? null;
}

/** Whether quitting should make a snapshot: there is none yet, or the newest is older than BACKUP_ON_QUIT_AFTER_MS. */
export async function backupDueOnQuit(userData: string, now = Date.now()): Promise<boolean> {
  const last = await lastBackupAt(userData);
  return last === null || now - last > BACKUP_ON_QUIT_AFTER_MS;
}

/**
 * The folder in backups/ (with the day after it) that keeps, for good, the daily snapshot from just before a hold began
 * (module-data.ts holdLeftovers): it still has the lost file. It isn't a day's name, so pruning never touches it.
 */
export const KEPT_BEFORE_HOLD = "before-missing-list-";

/** The daily snapshots as a hold sees them: which to keep for good, and keeping it. */
export function holdBackups(userData: string): HoldBackups {
  const root = backupsDir(userData);
  const days = async () => (await readdir(root).catch(() => [] as string[])).filter((name) => DAY.test(name)).sort();
  return {
    newest: async () => (await days()).at(-1) ?? null,
    listing: async (ids) => {
      const wanted = new Set(ids.map((id) => id.toLowerCase()));
      for (const day of (await days()).reverse()) {
        // Only what the snapshot's library lists counts: its workspace file also keeps the panels of workspaces the
        // library no longer lists (workspace.ts unlisted), which snapshots made after the loss have too.
        const listed = Object.keys(savedRecord(await readJson(path.join(root, day, LIBRARY_FILE)), "workspaces"));
        if (listed.some((id) => wanted.has(id.toLowerCase()))) return day;
        const spaces = savedRecord(await readJson(path.join(root, day, WORKSPACE_FILE)), "workspaces");
        for (const id of listed) {
          const instances = (spaces[id] as { instances?: unknown } | undefined)?.instances;
          if (!Array.isArray(instances)) continue;
          if (instances.some((item) => typeof (item as { instanceId?: unknown } | null)?.instanceId === "string" && wanted.has((item as { instanceId: string }).instanceId.toLowerCase()))) return day;
        }
      }
      return null;
    },
    // Renamed, or copied when the rename is refused (another program has a file in it open).
    keep: async (day) => {
      const target = path.join(root, `${KEPT_BEFORE_HOLD}${day}`);
      const from = path.join(root, day);
      if ((await pathExists(target)) || !(await pathExists(from))) return;
      try {
        await rename(from, target);
      } catch (error) {
        const partial = `${target}.partial`;
        try {
          await cp(from, partial, { recursive: true });
          await rename(partial, target);
        } catch {
          await rm(partial, { recursive: true, force: true });
          throw error;
        }
      }
    },
  };
}

/** Parsed JSON of a snapshot's file, or null when it is missing or damaged. */
async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as unknown;
  } catch {
    return null;
  }
}

/** The record under `key` of a saved file (or `games`, its name before the Game → Workspace rename), else empty. */
function savedRecord(saved: unknown, key: "workspaces"): Record<string, unknown> {
  const record = (value: unknown) => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
  const top = record(saved);
  return record(top?.[key]) ?? record(top?.games) ?? {};
}

/** Deletes snapshots older than the newest `keep`, and leftovers of an interrupted one. `spare`: days never deleted. */
export async function pruneBackups(root: string, keep: number, spare: readonly string[] = []): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(root);
  } catch {
    return [];
  }
  const removed: string[] = [];
  const days = names.filter((name) => DAY.test(name) && !spare.includes(name)).sort().reverse();
  for (const name of [...days.slice(keep), ...names.filter((name) => name.endsWith(".partial"))]) {
    await rm(path.join(root, name), { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}
