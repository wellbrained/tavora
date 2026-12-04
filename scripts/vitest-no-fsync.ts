import { open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

// writeFileAtomic flushes every file to the disk (FileHandle.sync) so a power cut can't leave it half written. A test
// can't see that: a power cut doesn't happen inside one. On macOS it is also a full flush that takes tens of
// milliseconds and far more when many test files write at once, which is what made the slow tests time out. So tests
// skip the flush; the write and the rename around it stay real.
const probe = path.join(tmpdir(), `tavora-fsync-probe-${process.pid}`);
const handle = await open(probe, "w");
const prototype = Object.getPrototypeOf(handle) as { sync: () => Promise<void> };
await handle.close();
await rm(probe, { force: true });
prototype.sync = async () => undefined;

// The service's SQLite databases flush too (synchronous = FULL, SQLite's default): every write, and every table a new
// database makes, waits for the disk, about 16 flushes for a new catalog alone. On Windows runners a flush is slow and,
// when many test files write at once, far slower: tests that make a fresh catalog per upload (catalog-moderation,
// catalog-publish) waited past 30 s there. So every connection turns the flush off before its first statement
// (openStateDb's busy_timeout); what is written and read stays real. This file runs for the jsdom tests too, whose
// imports Vite bundles and where it can't bundle node:sqlite, so SQLite is taken from Node at run time, not imported.
// Not on Node 22 (CI's node-22 job, on Linux, where a flush is cheap): it would say SQLite is experimental in every worker.
const sqlite = Number(process.versions.node.split(".")[0]) >= 24 ? (process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite")) : undefined;
if (sqlite) {
  const exec = sqlite.DatabaseSync.prototype.exec;
  const unflushed = new WeakSet<DatabaseSync>();
  sqlite.DatabaseSync.prototype.exec = function (this: DatabaseSync, sql: string) {
    if (this.isOpen && !unflushed.has(this)) {
      unflushed.add(this);
      exec.call(this, "pragma synchronous = off");
    }
    return exec.call(this, sql);
  };
}
