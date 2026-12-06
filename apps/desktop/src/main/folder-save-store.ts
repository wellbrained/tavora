// What Tavora keeps of the files it saves for one module (folder-save-host.ts): each save, with the files it replaced, so
// the user can undo it in Tavora. Kept per publisher and module, on this PC only (outside backups and cloud copies), and
// by Tavora: deleting the module's data or taking its grant back leaves it, as it is the user's way back.
//
// - The old files are written and flushed first, then the save is recorded as `writing`, and only then is any file of the
//   user's touched. A save a crash left `writing` is put back at the next start (folder-save-files.ts rollBack).
// - Kept: the newest KEEP_SAVES saves of the module, none older than KEEP_MS, and at most KEEP_BYTES of old files; the
//   oldest go first. An undone save keeps no old files; it is listed until it is old enough to go.
import { createHash, randomBytes } from "node:crypto";
import { mkdir, open, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { isModuleId, isOwnerId } from "@tavora/module-schema";
import { insidePath } from "./folder-access";
import { SAVED_FILES, SavedFile } from "./saved-file";

export const FOLDER_SAVES_DIR = "folder-saves";
export const KEEP_SAVES = 20;
export const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
export const KEEP_BYTES = 1024 * 1024 * 1024;

/** One file of a save: where (inside the folder), what it was before (null: it was new) and what Tavora wrote. */
export interface SavedFileRecord {
  path: string;
  label: string | null;
  size: number;
  sha256: string;
  oldSize: number | null;
  oldSha256: string | null;
}

/**
 * One save. `base` is where the folder really was. `created`: folders Tavora made for it, inside the folder, deepest
 * last. `writing`: recorded before the first file was touched and not finished yet.
 */
export interface SaveRecord {
  id: string;
  at: number;
  title: string | null;
  folder: string;
  base: string;
  state: "writing" | "saved" | "undone";
  files: SavedFileRecord[];
  created: string[];
}

export const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const record = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const isTime = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isSize = isTime;
const isHash = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const SAVE_ID = /^[0-9a-f]{16}$/;
const STATES: readonly SaveRecord["state"][] = ["writing", "saved", "undone"];

function readFile(raw: unknown): SavedFileRecord | null {
  const { path: inside, label, size, sha256: hash, oldSize, oldSha256 } = record(raw);
  if (!insidePath(inside) || !isSize(size) || !isHash(hash)) return null;
  if (!((oldSize === null && oldSha256 === null) || (isSize(oldSize) && isHash(oldSha256)))) return null;
  return { path: inside as string, label: typeof label === "string" ? label.slice(0, 60) : null, size, sha256: hash, oldSize: oldSize as number | null, oldSha256: oldSha256 as string | null };
}

/** A save as it was recorded, or null when it can't be one; what it names is inside its folder, whatever the file says. */
function readSave(raw: unknown): SaveRecord | null {
  const { id, at, title, folder, base, state, files, created } = record(raw);
  if (typeof id !== "string" || !SAVE_ID.test(id) || !isTime(at) || typeof folder !== "string" || typeof base !== "string" || !path.isAbsolute(base)) return null;
  if (!STATES.includes(state as SaveRecord["state"]) || !Array.isArray(files) || !Array.isArray(created)) return null;
  const read = files.map(readFile);
  if (read.length === 0 || read.some((file) => file === null)) return null;
  if (!created.every((item) => insidePath(item) !== null)) return null;
  return { id, at, title: typeof title === "string" ? title.slice(0, 80) : null, folder, base, state: state as SaveRecord["state"], files: read as SavedFileRecord[], created: created as string[] };
}

/** Writes a file and flushes it to the disk before it counts. */
async function writeFlushed(file: string, bytes: Uint8Array): Promise<void> {
  const handle = await open(file, "wx");
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export class FolderSaveStore {
  private readonly file: SavedFile;
  readonly dir: string;
  /**
   * Every change, the old files a save keeps and the sweep of old files no save names wait for each other, so a sweep
   * never takes the files of a save that is just beginning.
   */
  private chain: Promise<unknown> = Promise.resolve();
  /** Saves being undone now: prune() leaves them and their old files. */
  private readonly held = new Set<string>();

  constructor(
    userData: string,
    owner: string,
    moduleId: string,
    private readonly now: () => number = Date.now,
  ) {
    if (!isOwnerId(owner) || !isModuleId(moduleId)) throw Error("Invalid folder save scope");
    this.dir = path.join(userData, FOLDER_SAVES_DIR, owner, moduleId);
    this.file = new SavedFile(path.join(this.dir, "saves.json"), SAVED_FILES.folderSaves);
  }

  /** Where a save keeps the old file of its `index`th file. */
  oldFile(id: string, index: number): string {
    if (!SAVE_ID.test(id)) throw Error("Invalid save id");
    return path.join(this.dir, id, `${index}.old`);
  }

  async list(): Promise<SaveRecord[]> {
    const saved = await this.file.read();
    const saves = Array.isArray(saved?.saves) ? saved.saves.map(readSave).filter((save): save is SaveRecord => save !== null) : [];
    return saves.sort((a, b) => b.at - a.at);
  }

  async get(id: string): Promise<SaveRecord | null> {
    return (await this.list()).find((save) => save.id === id) ?? null;
  }

  /** Runs `task` with the save `id` kept from prune() meanwhile. */
  async holding<T>(id: string, task: () => Promise<T>): Promise<T> {
    this.held.add(id);
    try {
      return await task();
    } finally {
      this.held.delete(id);
    }
  }

  /** Resolves once every change asked for so far is done, prunes included (tests wait on it before cleaning up). */
  async idle(): Promise<void> {
    let seen: Promise<unknown>;
    do {
      seen = this.chain;
      await seen;
    } while (seen !== this.chain);
  }

  /** Runs `task` after every change asked for before it. */
  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(task);
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** Changes the list and saves it; only then it counts. In turn. */
  private async changeNow<T>(apply: (saves: SaveRecord[]) => T): Promise<T> {
    const saves = await this.list();
    const result = apply(saves);
    await this.file.write({ saves });
    return result;
  }

  /**
   * Keeps the old files of a save (null for a file that is new), flushed to the disk, then records it as `writing`.
   * Answers its id. Only after this may the first of the user's files change.
   */
  begin(save: Omit<SaveRecord, "id" | "at" | "state">, olds: readonly (Uint8Array | null)[]): Promise<string> {
    return this.inTurn(async () => {
      const id = randomBytes(8).toString("hex");
      try {
        await mkdir(path.join(this.dir, id), { recursive: true });
        for (const [index, old] of olds.entries()) if (old) await writeFlushed(this.oldFile(id, index), old);
        await this.changeNow((saves) => void saves.unshift({ ...save, id, at: this.now(), state: "writing" }));
      } catch (error) {
        await rm(path.join(this.dir, id), { recursive: true, force: true }).catch(() => undefined);
        throw error;
      }
      return id;
    });
  }

  /**
   * What a save made: `saved`, or `undone` (its old files go). Null: it was put back whole, so it goes from the list.
   */
  settle(id: string, state: "saved" | "undone" | null, created?: string[]): Promise<void> {
    return this.inTurn(async () => {
      await this.changeNow((saves) => {
        const index = saves.findIndex((save) => save.id === id);
        if (index === -1) return;
        if (state === null) saves.splice(index, 1);
        else saves[index] = { ...saves[index]!, state, ...(created ? { created } : {}) };
      });
      if (state !== "saved") await rm(path.join(this.dir, id), { recursive: true, force: true }).catch(() => undefined);
    });
  }

  /**
   * Drops what isn't kept any more: past the newest KEEP_SAVES, older than KEEP_MS, or once the old files of the newer
   * ones reach KEEP_BYTES (that save and every older one); never one still `writing` or being undone. Then the
   * folders of old files no kept save names. Answers whether anything went.
   */
  prune(): Promise<boolean> {
    return this.inTurn(async () => {
      const dropped = await this.changeNow((saves) => {
        const now = this.now();
        let bytes = 0;
        let kept = 0;
        let full = false;
        const keep = saves.filter((save) => {
          // One not put back yet keeps its old files until it is: it is the user's only copy of what was there.
          if (save.state === "writing" || this.held.has(save.id)) return true;
          const old = save.state === "saved" ? save.files.reduce((sum, file) => sum + (file.oldSize ?? 0), 0) : 0;
          full ||= bytes + old > KEEP_BYTES;
          const stays = !full && kept < KEEP_SAVES && now - save.at < KEEP_MS;
          if (stays) {
            kept++;
            bytes += old;
          }
          return stays;
        });
        const gone = saves.length - keep.length;
        saves.splice(0, saves.length, ...keep);
        return gone;
      });
      const named = new Set((await this.list()).filter((save) => save.state !== "undone").map((save) => save.id));
      for (const entry of await readdir(this.dir, { withFileTypes: true }).catch(() => [])) {
        if (entry.isDirectory() && SAVE_ID.test(entry.name) && !named.has(entry.name)) await rm(path.join(this.dir, entry.name), { recursive: true, force: true }).catch(() => undefined);
      }
      return dropped > 0;
    });
  }
}
