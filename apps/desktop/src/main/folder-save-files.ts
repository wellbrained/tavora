// Saving whole files into a module's folder for it (folders.save, a folder entry's `save`), and putting them back. What
// may be saved is checked here, on every file, right before and while it is written: never through a link or junction,
// never a file that changed since the module read it, never a folder a pattern's `*` stands for that isn't there.
// The flow around it (the grant, the user's yes, the history) is folder-save-host.ts and folder-save-store.ts.
import { randomBytes } from "node:crypto";
import { lstat, mkdir, open, rename, rm, rmdir, unlink, type FileHandle } from "node:fs/promises";
import type { Stats } from "node:fs";
import path from "node:path";
import { saveMatch, type FolderAccess } from "@tavora/module-schema";
import { MAX_SAVE_BYTES, MAX_SAVE_FILE_BYTES, MAX_SAVE_FILES, MAX_SAVE_LABEL, MAX_SAVE_TITLE } from "@tavora/sdk/protocol";
import { HostError } from "./errors";
import { LibraryError } from "./library";
import { exactly, inBrowserProfile, insidePath, kindOf } from "./folder-access";
import { FolderSaveStore, sha256, type SavedFileRecord, type SaveRecord } from "./folder-save-store";
import { renameNew } from "./rename-new";

/** One file a module asks to save, as its call listed it, before any byte came. */
export interface SaveItem {
  path: string;
  parts: string[];
  size: number;
  text: boolean;
  ifModified: number | null;
  label: string | null;
}

/** A file checked and ready to be written: where it really goes, what is there now, and the folders to make first. */
export interface PlannedSave {
  item: SaveItem;
  data: Buffer;
  /** Where it is written (the real spelling of a file that is there). */
  full: string;
  old: Buffer | null;
  oldInfo: Pick<Stats, "mtimeMs" | "size" | "ino"> | null;
  /** Folders to make before it, inside the folder, outermost first. */
  make: string[][];
}

/** A path as Windows compares it (A to Z in any case), on every system, so a list is refused the same way everywhere. */
const fold = (text: string) => text.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
/** Plain words for Tavora's dialog: no control or invisible characters, trimmed, at most `max` characters. */
export function plainText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : null;
}

/** The title a module gave a save, as Tavora shows it, or null. */
export const readSaveTitle = (title: unknown): string | null => (title === undefined ? null : plainText(title, MAX_SAVE_TITLE));

/** Most characters of one name in a path to save: the temp file next to it needs room below Windows' 255. */
export const MAX_SAVE_NAME = 200;
/** A Windows short name (`CONFIG~1.INI`), which stands for another file: never asked for, so its being there says nothing. */
const SHORT_NAME = /~[0-9]/;
/** Characters that change how a name reads without being seen (direction marks, zero-width, controls). */
const HIDDEN_MARKS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** The files a module listed: shape and limits only, each path once, none inside another's place. */
export function readSaveItems(files: unknown): SaveItem[] {
  if (!Array.isArray(files) || files.length === 0 || files.length > MAX_SAVE_FILES) throw new HostError("INVALID_PARAMS", `save 1 to ${MAX_SAVE_FILES} files`);
  let total = 0;
  const items = files.map((raw: unknown): SaveItem => {
    const file = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const parts = insidePath(file.path);
    if (!parts) throw new HostError("INVALID_PARAMS", "each file needs a path inside the folder, joined by /");
    if (parts.some((part) => part.length > MAX_SAVE_NAME || SHORT_NAME.test(part) || HIDDEN_MARKS.test(part))) throw new HostError("INVALID_PARAMS", `each name in a path may have ${MAX_SAVE_NAME} characters at most, and no ~ with a digit after it or hidden marks`);
    const { size, text, ifModified, label } = file;
    if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) throw new HostError("INVALID_PARAMS", "size must be the file's size in bytes");
    if (size > MAX_SAVE_FILE_BYTES) throw new HostError("QUOTA_EXCEEDED", "a file may be at most 50 MB");
    if (typeof text !== "boolean") throw new HostError("INVALID_PARAMS", "text must be true or false");
    if (ifModified !== null && (typeof ifModified !== "number" || !Number.isSafeInteger(ifModified) || ifModified < 0)) throw new HostError("INVALID_PARAMS", "ifModified must be the file's modifiedAt from folders.list, or null for a new file");
    if (label !== undefined && typeof label !== "string") throw new HostError("INVALID_PARAMS", "label must be text");
    total += size;
    return { path: parts.join("/"), parts, size, text, ifModified: ifModified as number | null, label: plainText(label, MAX_SAVE_LABEL) };
  });
  if (total > MAX_SAVE_BYTES) throw new HostError("QUOTA_EXCEEDED", "the files may be at most 200 MB together");
  const files_ = new Set(items.map((item) => fold(item.path)));
  if (files_.size !== items.length) throw new HostError("INVALID_PARAMS", "a file is listed twice");
  for (const item of items) {
    for (let depth = 1; depth < item.parts.length; depth++) {
      if (files_.has(fold(item.parts.slice(0, depth).join("/")))) throw new HostError("INVALID_PARAMS", "a file can't be saved where another one goes as a folder");
    }
  }
  return items;
}

/** Whether the bytes of each text file are text: UTF-8 without a NUL, so Tavora's dialog can show every line of it. */
export function checkTexts(items: readonly SaveItem[], data: readonly Buffer[]): void {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  items.forEach((item, index) => {
    if (!item.text) return;
    let text: string;
    try {
      text = decoder.decode(data[index]);
    } catch {
      throw new HostError("INVALID_PARAMS", `${item.path} isn't UTF-8 text: send it as bytes`);
    }
    if (text.includes("\u0000")) throw new HostError("INVALID_PARAMS", `${item.path} isn't text: send it as bytes`);
  });
}

/** Whether every file may be saved in the folder as the manifest says: one of its `save` patterns, a file it may read. */
export function checkSaveAllowed(entry: FolderAccess, items: readonly SaveItem[]): void {
  for (const item of items) {
    if (!saveMatch(entry.save, item.parts) || kindOf(item.parts, entry) !== "read") throw new HostError("PERMISSION_DENIED", `This module may not save ${item.path}.`, { capability: "folders" });
  }
}

/** Whether a folder inside the folder is there (exactly that, not a link out), missing, or something else. */
async function folderAt(base: string, parts: string[]): Promise<"there" | "missing" | "refused"> {
  const info = await lstat(path.join(base, ...parts)).catch((error: NodeJS.ErrnoException) => (error.code === "ENOENT" || error.code === "ENOTDIR" ? null : Promise.reject(error)));
  if (!info) return "missing";
  if (info.isSymbolicLink() || !info.isDirectory()) return "refused";
  return (await exactly(base, parts)) ? "there" : "refused";
}

/** Reads a file there now, exactly that one: one name only (no second name for a file elsewhere), at most `max` bytes. */
async function readExactly(full: string, max: number): Promise<{ bytes: Buffer; info: Stats }> {
  let handle: FileHandle;
  try {
    handle = await open(full, "r");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new HostError("BAD_REQUEST", code === "EBUSY" || code === "EPERM" ? "A file is in use by another program. Try again." : "Can't read a file it would replace.");
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink > 1) throw new HostError("PERMISSION_DENIED", "A file it would replace has another name elsewhere, so Tavora won't touch it.", { capability: "folders" });
    if (info.size > max) throw new HostError("QUOTA_EXCEEDED", "A file it would replace is bigger than 50 MB.");
    const bytes = Buffer.alloc(info.size);
    let read = 0;
    while (read < info.size) {
      const part = await handle.read(bytes, read, info.size - read, read);
      if (!part.bytesRead) break;
      read += part.bytesRead;
    }
    if (read !== info.size) throw new HostError("CONFLICT", "A file changed while it was read. Try again.");
    return { bytes, info };
  } finally {
    await handle.close();
  }
}

/**
 * Checks each file where it goes, and reads what it replaces. A file that is there must be exactly the one the module
 * read (`ifModified`), and a new one must still be missing: else nothing is saved, with CONFLICT and every such path.
 * A folder a pattern's `*` stands for must be there; other folders are made. Nothing in a browser's profile, nothing
 * through a link. Changes nothing.
 */
export async function planSave(base: string, entry: FolderAccess, items: readonly SaveItem[], data: readonly Buffer[]): Promise<PlannedSave[]> {
  const plans: PlannedSave[] = [];
  const conflicts: string[] = [];
  let oldBytes = 0;
  for (const [index, item] of items.entries()) {
    const pattern = saveMatch(entry.save, item.parts);
    if (!pattern || kindOf(item.parts, entry) !== "read") throw new HostError("PERMISSION_DENIED", `This module may not save ${item.path}.`, { capability: "folders" });
    if (await inBrowserProfile(base, item.parts.slice(0, -1))) throw new HostError("PERMISSION_DENIED", `This module may not save ${item.path}.`, { capability: "folders" });
    const wanted = pattern.split("/");
    const make: string[][] = [];
    for (let depth = 1; depth < item.parts.length; depth++) {
      const folder = item.parts.slice(0, depth);
      const state = make.length > 0 ? "missing" : await folderAt(base, folder);
      if (state === "refused") throw new HostError("PERMISSION_DENIED", `This module may not save ${item.path}.`, { capability: "folders" });
      if (state === "missing") {
        if (wanted[depth - 1] === "*") throw new HostError("BAD_REQUEST", `${folder.join("/")} isn't there. A folder for * must be there already.`);
        make.push(folder);
      }
    }
    const full = path.join(base, ...item.parts);
    const info = make.length > 0 ? null : await lstat(full).catch((error: NodeJS.ErrnoException) => (error.code === "ENOENT" || error.code === "ENOTDIR" ? null : Promise.reject(error)));
    if (!info) {
      if (item.ifModified !== null) conflicts.push(item.path);
      plans.push({ item, data: data[index]!, full, old: null, oldInfo: null, make });
      continue;
    }
    if (item.ifModified === null) {
      conflicts.push(item.path);
      continue;
    }
    const real = info.isSymbolicLink() || !info.isFile() ? null : await exactly(base, item.parts);
    if (!real) throw new HostError("PERMISSION_DENIED", `This module may not save ${item.path}.`, { capability: "folders" });
    const { bytes, info: opened } = await readExactly(real, MAX_SAVE_FILE_BYTES);
    if (Math.floor(opened.mtimeMs) !== item.ifModified || opened.ino !== info.ino) {
      conflicts.push(item.path);
      continue;
    }
    oldBytes += bytes.byteLength;
    if (oldBytes > MAX_SAVE_BYTES) throw new HostError("QUOTA_EXCEEDED", "The files it would replace are bigger than 200 MB together.");
    plans.push({ item, data: data[index]!, full: real, old: bytes, oldInfo: { mtimeMs: opened.mtimeMs, size: opened.size, ino: opened.ino }, make });
  }
  if (conflicts.length > 0) throw new HostError("CONFLICT", "A file changed since the module read it. List the folder again.", { paths: conflicts });
  return plans;
}

/** Each file again, right before writing: the same file is there (or still none). CONFLICT with every path that isn't. */
export async function recheck(plans: readonly PlannedSave[]): Promise<void> {
  const conflicts: string[] = [];
  for (const plan of plans) {
    const info = await lstat(plan.full).catch(() => null);
    const same = plan.oldInfo === null ? info === null : info !== null && info.isFile() && !info.isSymbolicLink() && info.mtimeMs === plan.oldInfo.mtimeMs && info.size === plan.oldInfo.size && info.ino === plan.oldInfo.ino;
    if (!same) conflicts.push(plan.item.path);
  }
  if (conflicts.length > 0) throw new HostError("CONFLICT", "A file changed while you were asked. Try again.", { paths: conflicts });
}

/** A temp file next to `full` that no module sees (its name starts with a dot), flushed to the disk. */
async function writeTemp(full: string, bytes: Uint8Array): Promise<string> {
  const temp = path.join(path.dirname(full), `.${path.basename(full)}.${randomBytes(6).toString("hex")}.tavora-save`);
  const handle = await open(temp, "wx");
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } catch (error) {
    await handle.close().catch(() => undefined);
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
  await handle.close();
  return temp;
}

const inUse = (code: string | undefined) => code === "EBUSY" || code === "EPERM" || code === "EACCES";

/** Puts `bytes` in place of `full`: over the file there when `replace`, else only when the name is free. */
async function putInPlace(full: string, bytes: Uint8Array, replace: boolean, path_: string): Promise<void> {
  const temp = await writeTemp(full, bytes);
  try {
    if (replace) {
      await rename(temp, full).catch((error: NodeJS.ErrnoException) => {
        throw inUse(error.code) ? new HostError("BAD_REQUEST", `${path_} is in use by another program. Close it and try again.`) : error;
      });
      return;
    }
    const result = await renameNew(temp, full);
    if (result === "taken") throw new HostError("CONFLICT", "A file appeared where a new one goes. Try again.", { paths: [path_] });
    if (result === "held" || result === "denied") throw new HostError("BAD_REQUEST", `${path_} is in use by another program. Close it and try again.`);
    if (result !== "done") throw new HostError("BAD_REQUEST", `Can't save ${path_}.`);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

/** Makes one folder inside the folder; one made meanwhile by someone else must be a plain folder. Answers whether Tavora made it. */
async function makeFolder(base: string, parts: string[]): Promise<boolean> {
  try {
    await mkdir(path.join(base, ...parts));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST" || (await folderAt(base, parts)) !== "there") throw error;
    return false;
  }
}

/**
 * Saves the planned files: their old files are kept and the save recorded first (store.begin), then each file is put in
 * place, the one there checked right before. When one fails, the ones Tavora put in place are put back and the error
 * goes on; when even that fails, the save stays `writing` and is put back at the next start.
 */
export async function writeSave(store: FolderSaveStore, base: string, folder: string, title: string | null, plans: readonly PlannedSave[]): Promise<string> {
  const planned = plans.flatMap((plan) => plan.make.map((parts) => parts.join("/")));
  const created = [...new Set(planned)];
  const files: SavedFileRecord[] = plans.map((plan) => ({
    path: plan.item.path,
    label: plan.item.label,
    size: plan.data.byteLength,
    sha256: sha256(plan.data),
    oldSize: plan.old?.byteLength ?? null,
    oldSha256: plan.old ? sha256(plan.old) : null,
  }));
  const id = await store.begin({ title, folder, base, files, created }, plans.map((plan) => plan.old));
  const made: string[] = [];
  /** The files Tavora put in place so far, by their index: only these are put back after a failure. */
  const written = new Set<number>();
  try {
    await recheck(plans);
    for (const [index, plan] of plans.entries()) {
      for (const parts of plan.make) if (!made.includes(parts.join("/")) && (await makeFolder(base, parts))) made.push(parts.join("/"));
      if (plan.oldInfo) {
        const info = await lstat(plan.full).catch(() => null);
        if (!info || info.mtimeMs !== plan.oldInfo.mtimeMs || info.size !== plan.oldInfo.size || info.ino !== plan.oldInfo.ino) throw new HostError("CONFLICT", "A file changed while it was saved. Nothing was saved.", { paths: [plan.item.path] });
      }
      await putInPlace(plan.full, plan.data, plan.oldInfo !== null, plan.item.path);
      written.add(index);
    }
  } catch (error) {
    const record: SaveRecord = { id, at: 0, title, folder, base, state: "writing", files, created: made };
    await rollBack(store, record, written).catch((failed: unknown) => console.error("[tavora] putting back a save that failed went wrong", failed));
    throw error;
  }
  try {
    await store.settle(id, "saved", made);
  } catch (error) {
    const record: SaveRecord = { id, at: 0, title, folder, base, state: "writing", files, created: made };
    await rollBack(store, record, written).catch((failed: unknown) => console.error("[tavora] putting back a save that couldn't be recorded went wrong", failed));
    throw error;
  }
  return id;
}

/** What putting one file back found: done, or the file changed since Tavora wrote it (left as it is). It throws when it can't. */
type PutBack = "done" | "changed";

/** Puts one file of a save back as it was: the old one in place, a new one gone. Only while it is exactly what Tavora wrote. */
async function putBack(store: FolderSaveStore, record: SaveRecord, index: number): Promise<PutBack> {
  const file = record.files[index]!;
  const parts = insidePath(file.path)!;
  const full = path.join(record.base, ...parts);
  const info = await lstat(full).catch((error: NodeJS.ErrnoException) => (error.code === "ENOENT" || error.code === "ENOTDIR" ? null : Promise.reject(error)));
  if (!info) return file.oldSha256 === null ? "done" : "changed";
  if (info.isSymbolicLink() || !info.isFile() || !(await exactly(record.base, parts))) return "changed";
  // A file with another name elsewhere, or one bigger than either version, isn't one Tavora knows.
  const max = Math.max(file.size, file.oldSize ?? 0);
  if (info.nlink > 1 || info.size > max) return "changed";
  // Held by another program: an error, so the save stays as it is and can be undone again.
  const { bytes } = await readExactly(full, max);
  const now = sha256(bytes);
  if (now === file.oldSha256) return "done";
  if (now !== file.sha256) return "changed";
  if (file.oldSha256 === null) {
    await unlink(full);
    return "done";
  }
  const { bytes: old } = await readExactly(store.oldFile(record.id, index), file.oldSize!);
  if (sha256(old) !== file.oldSha256) throw new Error("A kept old file is damaged.");
  await putInPlace(full, old, true, file.path);
  return "done";
}

/** Removes the folders a save made, deepest first, while they are empty. */
async function removeMade(base: string, created: readonly string[]): Promise<void> {
  for (const folder of [...created].reverse()) {
    const parts = insidePath(folder);
    if (parts && (await folderAt(base, parts)) === "there") await rmdir(path.join(base, ...parts)).catch(() => undefined);
  }
}

/**
 * Puts a save that failed (`only`: the files Tavora put in place) or a crash left `writing` (every file, as which were
 * written isn't known) back as it was, and takes it off the list. When a file can't be put back (another program holds
 * it), or the folder isn't there, the save stays `writing` with its old files, so the next start tries again.
 */
export async function rollBack(store: FolderSaveStore, record: SaveRecord, only?: ReadonlySet<number>): Promise<boolean> {
  if (!(await lstat(record.base).catch(() => null))?.isDirectory()) return false;
  let whole = true;
  for (let index = record.files.length - 1; index >= 0; index--) {
    if (only && !only.has(index)) continue;
    try {
      await putBack(store, record, index);
    } catch (error) {
      console.error("[tavora] putting a file back failed", error);
      whole = false;
    }
  }
  await removeMade(record.base, record.created);
  if (whole) await store.settle(record.id, null);
  return whole;
}

/**
 * Undoes a save the user chose. `changed`: files left as they are because they changed since (paths inside the folder).
 * `held`: files another program holds, so they couldn't be put back yet; then the save stays as it is, with its old
 * files, and can be undone again (what was put back stays put back).
 */
export async function undoSave(store: FolderSaveStore, record: SaveRecord): Promise<{ changed: string[]; held: string[] }> {
  if (record.state !== "saved") throw new LibraryError("error.saveUndone");
  if (!(await lstat(record.base).catch(() => null))?.isDirectory()) throw new LibraryError("error.saveFolderGone");
  const changed: string[] = [];
  const held: string[] = [];
  for (let index = record.files.length - 1; index >= 0; index--) {
    const path_ = record.files[index]!.path;
    try {
      if ((await putBack(store, record, index)) === "changed") changed.unshift(path_);
    } catch (error) {
      console.error("[tavora] undoing a file failed", error);
      held.unshift(path_);
    }
  }
  if (held.length > 0) return { changed, held };
  await removeMade(record.base, record.created);
  await store.settle(record.id, "undone");
  return { changed, held };
}
