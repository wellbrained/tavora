import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FILE_MIN_BYTES, MODULE_STORAGE_LIMIT, nextWait, STORAGE_IDLE_TICKS, storageUsage } from "./storage-guard";

let dir: string;
beforeEach(async () => void (dir = await mkdtemp(path.join(os.tmpdir(), "tavora-guard-"))));
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("storageUsage", () => {
  it("adds up files in nested folders, each at least a disk cluster", async () => {
    await mkdir(path.join(dir, "IndexedDB", "b"), { recursive: true });
    await writeFile(path.join(dir, "one"), Buffer.alloc(100));
    await writeFile(path.join(dir, "IndexedDB", "two"), Buffer.alloc(10_000));
    await writeFile(path.join(dir, "IndexedDB", "b", "three"), Buffer.alloc(50));
    expect(await storageUsage(dir)).toEqual({ bytes: 2 * FILE_MIN_BYTES + 10_000, files: 3, over: false });
  });

  it("treats a missing folder as empty", async () => {
    expect(await storageUsage(path.join(dir, "nope"))).toEqual({ bytes: 0, files: 0, over: false });
  });

  it("leaves out Chromium's own caches, however full: a module showing many pictures stores nothing", async () => {
    for (const cache of ["Cache", "Code Cache", "GPUCache", "DawnWebGPUCache"]) {
      await mkdir(path.join(dir, cache, "Cache_Data"), { recursive: true });
      await writeFile(path.join(dir, cache, "Cache_Data", "data_1"), Buffer.alloc(50_000));
      for (let n = 0; n < 30; n++) await writeFile(path.join(dir, cache, "Cache_Data", `f_${n}`), "x");
    }
    await mkdir(path.join(dir, "Local Storage"));
    await writeFile(path.join(dir, "Local Storage", "000003.log"), Buffer.alloc(5_000));
    expect(await storageUsage(dir, 10 * FILE_MIN_BYTES)).toEqual({ bytes: 5_000, files: 1, over: false });
  });

  it("counts a folder named like a cache inside the module's storage", async () => {
    await mkdir(path.join(dir, "Service Worker", "CacheStorage", "Cache"), { recursive: true });
    await writeFile(path.join(dir, "Service Worker", "CacheStorage", "Cache", "entry"), Buffer.alloc(9_000));
    expect((await storageUsage(dir)).bytes).toBe(9_000);
  });

  it("is over past the limit, not at it, and stops walking there", async () => {
    await writeFile(path.join(dir, "data"), Buffer.alloc(10_000));
    expect((await storageUsage(dir, 10_000)).over).toBe(false);
    expect((await storageUsage(dir, 9_999)).over).toBe(true);
    for (let n = 0; n < 20; n++) await writeFile(path.join(dir, `f${n}`), "x");
    const usage = await storageUsage(dir, 3 * FILE_MIN_BYTES);
    expect(usage.over).toBe(true);
    expect(usage.files).toBeLessThan(5);
  });

  // Thousands of files take a while to write on a busy PC: written in batches, with time to spare.
  it("goes over with many tiny files only as far as they cost the disk, not by their count alone", { timeout: 60_000 }, async () => {
    for (let n = 0; n < 6_000; n += 200) await Promise.all(Array.from({ length: 200 }, (_, i) => writeFile(path.join(dir, `f${n + i}`), "x")));
    // 6,000 files once counted as over whatever their size; at a cluster each they are about 23 MB.
    expect(await storageUsage(dir)).toEqual({ bytes: 6_000 * FILE_MIN_BYTES, files: 6_000, over: false });
    expect((await storageUsage(dir, 5_000 * FILE_MIN_BYTES)).over).toBe(true);
  });

  it("does not follow links out of the folder", async () => {
    const outside = await mkdtemp(path.join(os.tmpdir(), "tavora-outside-"));
    try {
      await writeFile(path.join(outside, "big"), Buffer.alloc(10_000));
      await symlink(outside, path.join(dir, "link"), "junction");
      expect((await storageUsage(dir)).bytes).toBe(0);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

describe("nextWait", () => {
  const limit = MODULE_STORAGE_LIMIT;
  it("measures every tick at first and while the storage changes", () => {
    expect(nextWait(1, undefined, 100, limit)).toBe(1);
    expect(nextWait(8, 100, 200, limit)).toBe(1);
    expect(nextWait(4, 200, 100, limit)).toBe(1);
  });

  it("waits twice as long each time the storage stayed the same, up to STORAGE_IDLE_TICKS", () => {
    const waits: number[] = [];
    let wait = 1;
    for (let n = 0; n < 6; n++) waits.push((wait = nextWait(wait, 100, 100, limit)));
    expect(waits).toEqual([2, 4, 8, 8, 8, 8]);
    expect(STORAGE_IDLE_TICKS).toBe(8);
  });

  it("measures every tick past half the limit, even when nothing changes", () => {
    expect(nextWait(4, limit / 2 + 1, limit / 2 + 1, limit)).toBe(1);
  });
});
