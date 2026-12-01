// Organizing files for a module (manifest permissions.organize, the decision log of 2026-12-01): Tavora renames a file
// and moves it into folders, never the module, and never changes what is in it. This is the part that touches the disk:
// one file at a time, each checked again right before and after. The grant, the user's questions and the history are
// organize-host.ts.
//
// What holds for every move, whatever the module asks:
// - Only a file of a type Tavora organizes (ORGANIZE_KINDS) that the module may read, at exactly the path it names
//   (folder-access.ts): no link, junction, short name or second name (hard link) of a file.
// - It stays below its home, the folder its kind lives in (a replay's own Replays/Multiplayer), so one profile's replay
//   never ends up with another's, and it keeps its extension.
// - Nothing is ever replaced (rename-new.ts): a taken name gets a number. Nothing moves to another drive, as that would
//   be a copy and a delete.
// - The file is finished: not changed for SETTLED_MS. One another program uses is left for later, never forced.
// Like a read, another program on the PC that swaps folders at exactly the right moments can still get past.
import { lstat, mkdir } from "node:fs/promises";
import path from "node:path";
import { isFolderName, isSecretFileName, type FolderAccess, type OrganizeAccess } from "@tavora/module-schema";
import { exactly, insidePath, kindOf, inBrowserProfile, MAX_FOLDER_LEVELS } from "./folder-access";
import { isFileId, sameFileId, type FileId } from "./fsutil";
import { renameNew } from "./rename-new";

/**
 * How each type of ORGANIZE_TYPES (module-schema) is organized. `home`: the folders, one in the other, that its files
 * live in and never leave. A type without an entry here is never organized.
 */
export const ORGANIZE_KINDS: Readonly<Record<string, { readonly home: readonly string[] }>> = {
  sc2replay: { home: ["Replays", "Multiplayer"] },
};

/** How long a file must not have changed before it is organized, so one still being written is never touched. */
export const SETTLED_MS = 10_000;
/** Most folders below its home a file may go into, and the longest name (without the extension) and folder name. */
export const MAX_ORGANIZE_FOLDERS = 4;
export const MAX_ORGANIZE_NAME = 180;
export const MAX_ORGANIZE_FOLDER_NAME = 64;
/** The longest whole path of an organized file: many games can't open longer ones. */
export const MAX_ORGANIZE_PATH = 250;
/** The highest number put behind a taken name, as in "name (2)". */
export const MAX_NUMBER = 99;

/** What a module asks for one file: its path in the folder, the new name without the extension, and the folders below its home. */
export interface OrganizeItem {
  path: string;
  name: string;
  folders: string[];
}

/**
 * Why a file wasn't organized. `missing`: not there, or not exactly the file named. `in-use`: another program uses it.
 * `not-finished`: changed a moment ago. `not-allowed`: not a file, a type or a place Tavora organizes. `bad-name`: the
 * new name or a folder can't be used. `name-taken`: every number behind the name is taken too. `unchanged`: it is
 * there already.
 */
export type OrganizeSkip = "missing" | "in-use" | "not-finished" | "not-allowed" | "bad-name" | "name-taken" | "unchanged";

/** A file as it may be organized: where it is and goes, as names inside the folder, and which file it is. */
export interface PlannedMove {
  from: string[];
  /** Its home, the folder it never leaves. */
  home: string[];
  folders: string[];
  /** The new name, without the number a taken one gets and without the extension. */
  name: string;
  /** With its dot, as the file has it now. */
  extension: string;
  id: FileId;
  /** When it last changed (ms since 1970), which organizing it doesn't change. */
  modifiedAt: number;
}

const same = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
const sameParts = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((part, index) => same(part, b[index]!));

/** Characters nobody sees that turn the text's direction around, so a name would read as another one in Tavora's list. */
const TURNS_TEXT = /[؜‎‏‪-‮⁦-⁩]/;

/** A name for a file or a folder Tavora may give: one Windows takes as it is, no hidden one and none that often holds a secret. */
function isNewName(value: unknown, longest: number): value is string {
  return typeof value === "string" && isFolderName(value, longest) && !value.startsWith(".") && !isSecretFileName(value) && !TURNS_TEXT.test(value) && value === value.normalize("NFC");
}

/** What a module sent, when it is an item at all; its names are checked by planMove. */
export function isOrganizeItem(value: unknown): value is OrganizeItem {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return typeof item.path === "string" && typeof item.name === "string" && Array.isArray(item.folders) && item.folders.every((folder) => typeof folder === "string");
}

/** The home of a file (its first parts), or null when it isn't in the folders its type lives in. */
export function homeOf(parts: readonly string[], type: string): string[] | null {
  const home = Object.hasOwn(ORGANIZE_KINDS, type) ? ORGANIZE_KINDS[type]!.home : undefined;
  if (!home) return null;
  // The first place, so a folder the user made by the same names inside doesn't narrow it.
  for (let at = 0; at + home.length < parts.length; at++) if (sameParts(parts.slice(at, at + home.length), home)) return parts.slice(0, at + home.length);
  return null;
}

/** The file at exactly this path inside `base`, when it is one to organize: where it really is and which file it is. */
async function fileAt(base: string, parts: string[], read: FolderAccess, organize: OrganizeAccess): Promise<{ real: string; parts: string[]; id: FileId; modifiedAt: number } | OrganizeSkip> {
  if (await inBrowserProfile(base, parts.slice(0, -1))) return "missing";
  const real = await exactly(base, parts);
  if (!real) return "missing";
  // As it is really written: what it is, is judged on that, never on the module's spelling.
  const inside = path.relative(base, real).split(path.sep);
  if (kindOf(inside, read) !== "read" || !organize.types.includes(typeOf(inside))) return "not-allowed";
  const info = await lstat(real, { bigint: true }).catch(() => null);
  if (!info) return "missing";
  // A second name could be a file outside the folder; without an id, the file couldn't be told from one put in its place.
  if (!info.isFile() || info.nlink !== 1n || !isFileId(info)) return "not-allowed";
  return { real, parts: inside, id: { dev: info.dev, ino: info.ino }, modifiedAt: Number(info.mtimeMs) };
}

/** The type of a file: its extension, lowercase and without the dot. */
export const typeOf = (parts: readonly string[]): string => path.extname(parts.at(-1) ?? "").slice(1).toLowerCase();

/** Checks what a module asks for a file and finds it, without changing anything. */
export async function planMove(base: string, item: OrganizeItem, read: FolderAccess, organize: OrganizeAccess, now = Date.now()): Promise<PlannedMove | OrganizeSkip> {
  const parts = insidePath(item.path);
  if (!parts || read.path !== organize.path) return "not-allowed";
  if (item.folders.length > MAX_ORGANIZE_FOLDERS || !item.folders.every((folder) => isNewName(folder, MAX_ORGANIZE_FOLDER_NAME))) return "bad-name";
  const found = await fileAt(base, parts, read, organize);
  if (typeof found === "string") return found;
  const home = homeOf(found.parts, typeOf(found.parts));
  if (!home) return "not-allowed";
  // Also one with a time in the future (a clock set back): it can't be told when that was.
  if (Math.abs(now - found.modifiedAt) < SETTLED_MS || found.modifiedAt > now) return "not-finished";
  const extension = path.extname(found.real);
  const plan: PlannedMove = { from: found.parts, home, folders: [...item.folders], name: item.name, extension, id: found.id, modifiedAt: found.modifiedAt };
  // The whole name counts, with the extension and the longest number: "CON" and ".env" are no names with one either.
  if (!isNewName(`${item.name}${extension}`, MAX_ORGANIZE_NAME) || !isNewName(item.name, MAX_ORGANIZE_NAME)) return "bad-name";
  const target = targetOf(plan, MAX_NUMBER);
  if (target.length > MAX_FOLDER_LEVELS + 1 || path.join(base, ...target).length > MAX_ORGANIZE_PATH) return "bad-name";
  if (kindOf(target, read) !== "read" || typeOf(target) !== typeOf(found.parts)) return "bad-name";
  if (isThere(plan)) return "unchanged";
  return plan;
}

/** Where a file goes, with a number behind its name from 2 on. */
export function targetOf(plan: PlannedMove, number = 1): string[] {
  return [...plan.home, ...plan.folders, `${plan.name}${number > 1 ? ` (${number})` : ""}${plan.extension}`];
}

/** Whether the file has its place already: the folders and the name, also with a number it got for a taken one. */
function isThere(plan: PlannedMove): boolean {
  if (!sameParts(plan.from.slice(0, -1), [...plan.home, ...plan.folders])) return false;
  const name = plan.from.at(-1)!;
  for (let number = 1; number <= MAX_NUMBER; number++) {
    const wanted = targetOf(plan, number).at(-1)!;
    // Only its case changes: that is a change, for the name itself.
    if (number === 1 ? name === wanted : same(name, wanted)) return true;
  }
  return false;
}

/**
 * Moves the file of a plan: makes the folders that are missing, then renames it to the first free name. Every folder
 * must really be where the path says, and the file must still be the one planned, right before and after. `allowed` is
 * asked right before each rename (the grant may be taken back meanwhile). Answers where the file is now. `beforeTry` is
 * for tests, which change things right before the checks.
 */
export async function moveFile(base: string, plan: PlannedMove, read: FolderAccess, organize: OrganizeAccess, allowed: () => boolean, beforeTry?: (to: string[]) => Promise<void>): Promise<{ to: string[] } | OrganizeSkip> {
  const folder = await makeFolders(base, plan.home, plan.folders);
  if (!folder) return "not-allowed";
  for (let number = 1; number <= MAX_NUMBER; number++) {
    const to = [...folder, targetOf(plan, number).at(-1)!];
    await beforeTry?.(to);
    const found = await fileAt(base, plan.from, read, organize);
    if (typeof found === "string") return found;
    if (!sameFileId(found.id, plan.id)) return "missing";
    if (!(await isRealFolder(base, folder)) || !allowed()) return "not-allowed";
    const result = await renameNew(found.real, path.join(base, ...to));
    if (result === "taken") continue;
    if (result !== "done") return result === "held" ? "in-use" : result === "missing" ? "missing" : "not-allowed";
    if (await isFileAt(base, to, plan.id)) return { to };
    // A folder was swapped in between, so the file went somewhere else: back to where it was, unless that is taken.
    await renameNew(path.join(base, ...to), found.real).catch(() => undefined);
    return "not-allowed";
  }
  return "name-taken";
}

/** Puts an organized file back where it was. Never replaces anything, and only that same file, still where Tavora put it. */
export async function moveBack(base: string, moved: { from: string[]; to: string[]; id: FileId }): Promise<"done" | "moved" | "taken" | "in-use"> {
  if (!(await isFileAt(base, moved.to, moved.id))) return "moved";
  const folder = moved.from.slice(0, -1);
  // Its old folder was there when it was organized; one the user removed or replaced since isn't made again.
  if (!(await isRealFolder(base, folder)) || !(await isFileAt(base, moved.to, moved.id))) return "moved";
  const result = await renameNew(path.join(base, ...moved.to), path.join(base, ...moved.from));
  if (result === "taken") return "taken";
  if (result !== "done") return result === "held" ? "in-use" : "moved";
  if (await isFileAt(base, moved.from, moved.id)) return "done";
  await renameNew(path.join(base, ...moved.from), path.join(base, ...moved.to)).catch(() => undefined);
  return "moved";
}

/** Whether this very file is at exactly this path inside `base`, with no other name. */
export async function isFileAt(base: string, parts: string[], id: FileId): Promise<boolean> {
  const real = await exactly(base, parts);
  const info = real ? await lstat(real, { bigint: true }).catch(() => null) : null;
  return !!info && info.isFile() && info.nlink === 1n && isFileId(info) && sameFileId(info, id);
}

/** Whether a path inside `base` is really a folder there, not a link or junction to one. */
async function isRealFolder(base: string, parts: string[]): Promise<boolean> {
  const real = await exactly(base, parts);
  return !!real && (await lstat(real).catch(() => null))?.isDirectory() === true;
}

/** Makes the missing folders below a home, one by one, each really there before the next. Answers them as they are written. */
async function makeFolders(base: string, home: string[], folders: string[]): Promise<string[] | null> {
  let at = home;
  if (!(await isRealFolder(base, at))) return null;
  for (const name of folders) {
    const next = [...at, name];
    await mkdir(path.join(base, ...next)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
    const real = await exactly(base, next);
    if (!real || !(await isRealFolder(base, next))) return null;
    at = path.relative(base, real).split(path.sep);
  }
  return at;
}
