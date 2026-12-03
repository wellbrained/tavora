import { readdir, stat } from "node:fs/promises";
import path from "node:path";

// A module's own browser storage (IndexedDB, the origin-private file system,
// local storage, Cache Storage) lives in its session's folder and Chromium lets it grow to a
// large share of the disk. The bridge's storage has quotas; this is the
// matching limit for the rest, so a module cannot fill the user's disk.
// Chromium offers no per-origin quota to set, so the host measures the folder
// while the panel is open; past the limit, it stops the module there and asks the user whether to clear it
// (storage-purge.ts). A module
// can write for a second, or up to STORAGE_IDLE_TICKS seconds after a quiet while, before it is stopped.
//
// Only what the module keeps counts. The session folder also holds Chromium's own caches (the HTTP cache, compiled
// scripts, shaders), which Chromium keeps to a size of its own and empties itself: a module that shows many pictures,
// such as map tiles, fills them without storing anything, and stopping it for that would be wrong.

/** How much a module may keep in its browser storage, per workspace. */
export const MODULE_STORAGE_LIMIT = 256 * 1024 * 1024;
/** How often an open module's storage may be measured: the watch's tick. */
export const STORAGE_CHECK_MS = 1_000;
/** While the storage stays the same and well under the limit, a measure is skipped for up to this many ticks. */
export const STORAGE_IDLE_TICKS = 8;
/**
 * What a file costs at least, however small: the disk gives each file a whole cluster. A module that writes many tiny
 * files reaches the limit by their count, and a walk never has more than limit / FILE_MIN_BYTES files to look at.
 */
export const FILE_MIN_BYTES = 4096;
/**
 * Chromium's own caches, at the top of a session's folder. Chromium bounds and empties them itself; they are not the
 * module's storage. Anything else counts, so a storage Chromium adds later is measured too.
 */
export const CHROMIUM_CACHES: ReadonlySet<string> = new Set([
  "Cache",
  "Code Cache",
  "GPUCache",
  "DawnCache",
  "DawnGraphiteCache",
  "DawnWebGPUCache",
  "GrShaderCache",
  "ShaderCache",
  "Shared Dictionary",
]);

export interface StorageUsage {
  /** What the files cost, each at least FILE_MIN_BYTES; stops counting once past the limit. */
  bytes: number;
  files: number;
  /** Past the limit: the walk stopped there. */
  over: boolean;
}

/**
 * What a module keeps in its session folder `dir`, Chromium's caches left out. A missing folder is empty; links are not
 * followed. The walk stops as soon as the usage is past `limit`.
 */
export async function storageUsage(dir: string, limit = MODULE_STORAGE_LIMIT): Promise<StorageUsage> {
  const usage: StorageUsage = { bytes: 0, files: 0, over: false };
  const walk = async (current: string, top: boolean): Promise<void> => {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (usage.over) return;
      if (top && CHROMIUM_CACHES.has(entry.name)) continue;
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(file, false);
      } else if (entry.isFile()) {
        usage.files++;
        usage.bytes += Math.max(FILE_MIN_BYTES, (await stat(file).catch(() => ({ size: 0 }))).size);
        if (usage.bytes > limit) usage.over = true;
      }
    }
  };
  await walk(dir, true);
  return usage;
}

/**
 * How many ticks to wait before the next measure: one while the storage changes or is past half the limit, otherwise
 * twice the last wait, up to STORAGE_IDLE_TICKS. A module that starts writing after a quiet while is measured again
 * within STORAGE_IDLE_TICKS seconds, and every second from half the limit on.
 */
export function nextWait(last: number, before: number | undefined, now: number, limit: number): number {
  if (before === undefined || now !== before || now > limit / 2) return 1;
  return Math.min(STORAGE_IDLE_TICKS, last * 2);
}
