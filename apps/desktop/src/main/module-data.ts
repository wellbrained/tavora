import { lstat, mkdir, readdir, readFile, rename, rm, rmdir } from "node:fs/promises";
import path from "node:path";
import { isModuleId, isOwnerId, LOCAL_OWNER, OFFICIAL_OWNER } from "@tavora/module-schema";
import { parseBlobFileName } from "./blobs";
import { isWorkspaceId } from "./workspace-id";
import { pathExists, writeFileAtomic } from "./fsutil";
import { keepNewerCopy, setAside, type SavedRecord } from "./json";
import { SAVED_FILES, SavedFile } from "./saved-file";
import { defaultFilesRoot } from "./module-files";
import { OFFICIAL_PREFIX } from "./registry";
import { APP_DATA_DIR } from "./storage";

/**
 * The browser session of one module in one workspace. The owner is part of the
 * name, so a module from another publisher with the same id gets storage of
 * its own (S5). Electron names the directory after the partition with ":"
 * escaped, so no "/" may appear in it (that would nest directories).
 */
export function modulePartition(owner: string, moduleId: string, workspaceId: string): string {
  return `persist:module:${owner}:${moduleId}@${workspaceId}`;
}

/** Electron's directory name for a `persist:` partition, as it writes it on disk. */
export function partitionDirName(partition: string): string {
  return partition.slice("persist:".length).toLowerCase().replaceAll(":", "%3A");
}

/**
 * The folders modules keep data in, each laid out `<owner>/<module>/<workspace>`:
 * settings and documents, and files (pictures, see blobs.ts). The files can
 * sit in a folder the user chose (module-files.ts); callers pass it.
 */
function dataRoots(userData: string, blobRoot = defaultFilesRoot(userData)): string[] {
  return [path.join(userData, "module-data"), blobRoot];
}

/** Moves a folder to the Recycle Bin (Electron's shell.trashItem); throws when it can't. */
export type Trash = (dir: string) => Promise<void>;

/** The folders in the data folder only Tavora writes to, laid out `<owner>/<module>/<workspace>`. */
const ownRoots = (userData: string) => [path.join(userData, "module-data"), path.join(userData, "read-only-files")];

/**
 * `parent/name` when it is a real folder with exactly that name: not a link or junction, and not a folder whose name
 * only matches in another case (Windows names are case-insensitive, so a plain join would reach it).
 */
async function ownFolder(parent: string, name: string): Promise<string | null> {
  const names = await readdir(parent).catch(() => [] as string[]);
  if (!names.includes(name)) return null;
  const dir = path.join(parent, name);
  const info = await lstat(dir).catch(() => null);
  return info?.isDirectory() && !info.isSymbolicLink() ? dir : null;
}

/** `root/names…` when every step is a real folder with exactly that name (see ownFolder); null otherwise. */
export async function ownPath(root: string, ...names: string[]): Promise<string | null> {
  let dir = root;
  for (const name of names) {
    const next = await ownFolder(dir, name);
    if (!next) return null;
    dir = next;
  }
  return dir;
}

/** The real folders under `dir` (no links or junctions) whose names pass `pick`. */
async function ownFolders(dir: string, pick: (name: string) => boolean): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && pick(entry.name)).map((entry) => entry.name);
}

/** A file the host wrote into a module's files folder (blobs.ts): a stored file, or the temp file of a write cut off. */
const isOwnFile = (name: string) => parseBlobFileName(name) !== null || /^[0-9a-f]{32}\.tmp$/.test(name);

/**
 * Removes one workspace's (or `_app`'s) folder in the files folder, which may be the user's Pictures\Tavora: only the
 * files Tavora stored there, and the folder once it is empty. Whatever else is in it stays.
 */
async function removeOwnFiles(dir: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isFile() && isOwnFile(entry.name)) await rm(path.join(dir, entry.name), { force: true });
  }
  await rmdir(dir).catch(() => undefined);
}

/**
 * A folder of Tavora's in the files folder goes to the Recycle Bin, so the user can get it back. Where that can't be
 * done (no Recycle Bin there, or none given), `fallback` deletes only what Tavora put in it.
 */
async function removeFilesFolder(dir: string, trash: Trash | undefined, fallback: (dir: string) => Promise<void>): Promise<void> {
  if (trash) {
    try {
      await trash(dir);
      return;
    } catch {
      // Deleted below instead; a file that is held fails there too, and the caller hears of it.
    }
  }
  await fallback(dir);
}

/**
 * Deletes what modules stored on disk for one workspace: settings, documents and
 * files of every module of every owner, installed or not. Web storage in each
 * module's browser session is cleared separately by the host. Only folders Tavora made are touched: exactly
 * `<owner>/<module id>/<workspace id>`, never through a link or junction. The files folder can be the user's own
 * Pictures\Tavora, so there its folders go to the Recycle Bin (`trash`), or only Tavora's files in them are deleted.
 */
export async function deleteModuleData(userData: string, workspaceId: string, blobRoot = defaultFilesRoot(userData), trash?: Trash): Promise<void> {
  if (!isWorkspaceId(workspaceId)) throw new Error("invalid workspace id");
  const workspaceFolders = async function* (root: string) {
    for (const owner of await ownFolders(root, isOwnerId)) {
      for (const module of await ownFolders(path.join(root, owner), isModuleId)) {
        const dir = await ownFolder(path.join(root, owner, module), workspaceId);
        if (dir) yield dir;
      }
    }
  };
  // The files first: they are what another program can hold, and a failure there leaves the settings and documents intact.
  for await (const dir of workspaceFolders(blobRoot)) await removeFilesFolder(dir, trash, removeOwnFiles);
  for (const root of ownRoots(userData)) for await (const dir of workspaceFolders(root)) await rm(dir, { recursive: true, force: true });
}

/**
 * Electron keeps each module's browser storage in a partition directory
 * named after `persist:module:<owner>:<module>@<workspace>` (in older versions
 * `persist:module:<module>@<workspace>`, see migrateModuleData), and each workspace's Browser storage in
 * `persist:browser@<workspace>`. Returns the partition directories whose workspace is
 * not in `keep`, so they can be deleted at startup before any session for
 * them is opened.
 */
export function orphanedPartitions(userData: string, keep: ReadonlySet<string>): Promise<string[]> {
  return partitionsWhere(userData, (workspaceId) => !keep.has(workspaceId));
}

/** The partition directories (as orphanedPartitions finds them) of the given workspaces only. */
export function partitionsOf(userData: string, workspaceIds: Iterable<string>): Promise<string[]> {
  const ids = new Set([...workspaceIds].map((id) => id.toLowerCase()));
  return partitionsWhere(userData, (workspaceId) => ids.has(workspaceId));
}

async function partitionsWhere(userData: string, pick: (workspaceId: string) => boolean): Promise<string[]> {
  const root = path.join(userData, "Partitions");
  let names: string[];
  try {
    names = await readdir(root);
  } catch {
    return [];
  }
  return names
    .filter((name) => {
      const workspaceId = partitionWorkspace(name);
      return workspaceId !== null && pick(workspaceId);
    })
    .map((name) => path.join(root, name));
}

/** The workspace a module or Browser partition directory belongs to (lower case), or null for any other directory. */
export function partitionWorkspace(dir: string): string | null {
  const match = /^(?:module:(?:[a-z0-9]+:)?[a-z0-9.-]+|browser)@([a-z0-9-]+)$/.exec(safeDecode(path.basename(dir)));
  return match?.[1] ?? null;
}

/** In the data folder while some left-over browser storage and panel state is kept (holdLeftovers). */
export const SWEEP_HOLD_FILE = "sweep-hold.json";
/**
 * 2: the hold notes when it began (`since`), the daily backup it keeps for good (`backup`) and whether it began with
 * a lost file (`lost`).
 */
const SWEEP_HOLD_VERSION = 2;
/** How long a hold lasts after it began (Nik, 2026-12-10). */
export const SWEEP_HOLD_DAYS = 30;
const HOLD_MS = SWEEP_HOLD_DAYS * 24 * 60 * 60_000;
const DAY_NAME = /^\d{4}-\d{2}-\d{2}$/;

/** What the start sweep would delete: browser storage of workspaces not in the library, state of panels in no workspace. */
export interface Leftovers {
  workspaces: ReadonlySet<string>;
  panels: ReadonlySet<string>;
}

/** The daily backups as a hold sees them (backup.ts holdBackups). */
export interface HoldBackups {
  /** The newest daily backup's day, or null when there is none. */
  newest(): Promise<string | null>;
  /**
   * The newest daily backup that still lists one of `ids`: a workspace its library names, or a panel of one. The files
   * saved since the loss don't list them (else they wouldn't be held), so it is from before. Null when none does.
   */
  listing(ids: string[]): Promise<string | null>;
  /** Takes that day's backup out of the daily ones, so pruning never touches it. Done already, or gone: nothing. */
  keep(day: string): Promise<void>;
}

export interface HoldOptions {
  /** The cloud copy can't trust the data this start (cloud-copy-sync.ts dataHeld): everything is kept and the hold never ends meanwhile. */
  dataHeld?: boolean;
  now?: Date;
  /** Without it no backup is kept for good (tests of the rest). */
  backups?: HoldBackups;
  log?: (line: string) => void;
}

/**
 * What the user hears of the hold at this start: it began as their files couldn't be read, or it ended and swept (with
 * the backup from before kept for good, or without one: there was none).
 */
export type HoldNews = "started" | "ended" | "ended-without-backup" | null;

export interface HoldResult {
  /** The leftovers this start keeps; the sweep deletes the rest. */
  keep: Leftovers;
  news: HoldNews;
}

interface SavedHold {
  version: number;
  /** When the hold began, in ms; null in a file of version 1 or with a damaged date. */
  since: number | null;
  /** The day of the daily backup kept for good, or null. */
  backup: string | null;
  /** It began with a lost file (not only the cloud copy's data held); a version 1 hold counts as one, most likely. */
  lost: boolean;
  workspaces: string[] | null;
  panels: string[] | null;
}

/** The hold file's content, or null when it isn't JSON with an object in it. */
function parseHold(bytes: Buffer): SavedHold | null {
  let saved: unknown;
  try {
    saved = JSON.parse(bytes.toString("utf8"));
  } catch {
    return null;
  }
  if (typeof saved !== "object" || saved === null) return null;
  const { version, since, backup, lost, workspaces, panels } = saved as Record<string, unknown>;
  const strings = (value: unknown) => (Array.isArray(value) && value.every((item) => typeof item === "string") ? (value as string[]) : null);
  const time = typeof since === "string" ? Date.parse(since) : NaN;
  const number = typeof version === "number" ? version : 1;
  return {
    version: number,
    since: Number.isFinite(time) ? time : null,
    backup: typeof backup === "string" && DAY_NAME.test(backup) ? backup : null,
    lost: number < 2 || lost === true,
    workspaces: strings(workspaces),
    panels: strings(panels),
  };
}

/**
 * What a hold asks of the daily backups' pruning now. `prune` false while a hold runs: one that can't be read, is
 * damaged, is a newer Tavora's or has no start yet stops it as before (the next start settles it); one of ours lets it
 * go on once SWEEP_HOLD_DAYS are past its start, even while Tavora runs on without a start. `spare`: the day of the
 * backup it keeps for good, in case it couldn't be renamed yet (tried again at the next start).
 */
export async function holdPruning(userData: string, now = new Date()): Promise<{ prune: boolean; spare: string | null }> {
  let bytes: Buffer;
  try {
    bytes = await readFile(path.join(userData, SWEEP_HOLD_FILE));
  } catch (error) {
    return { prune: (error as NodeJS.ErrnoException).code === "ENOENT", spare: null };
  }
  const saved = parseHold(bytes);
  const spare = saved?.backup ?? null;
  if (saved === null || saved.version > SWEEP_HOLD_VERSION || saved.since === null) return { prune: false, spare };
  return { prune: now.getTime() >= saved.since + HOLD_MS, spare };
}

/**
 * Which leftovers this start keeps; the sweep deletes the rest. When library.json or workspace.json was missing or
 * unreadable this start (`filesRead` false), every leftover is most likely the user's, back once they restore the file:
 * all are kept, and the hold file names them, so later starts keep them too while Tavora saves new files meanwhile.
 * A later start keeps those that are still left over and sweeps everything else; once none is, the hold file goes.
 *
 * A hold ends SWEEP_HOLD_DAYS after it began: the next start sweeps what it held the normal way, even one that keeps
 * everything else (the file is still missing), and the daily backups are pruned again (holdPruning). A start that keeps
 * anything the hold didn't hold yet (files not read, the cloud copy's data held, a damaged or newer hold file) begins
 * the days again, so what it adds gets the whole time too. A hold from before it noted its start (version 1) begins its
 * days at this start, never ends at once. A date more than the days ahead (written while the clock ran ahead) begins
 * them again now; one only a little ahead stays, as the clock may just run behind for now. While the cloud copy's data
 * is held it never ends.
 *
 * When a hold begins because the files couldn't be read (`lost`), the user is told (`started`; not while the cloud
 * copy's data is held, as it asks then), and told again when it ends and swept something (`ended`). The daily backup
 * that still lists what it holds (HoldBackups.listing, else the newest one when it begins, as this start's own is only
 * made after this) is kept for good: looked for at each start until found, and its rename tried at each start until it
 * worked. One still not kept when the hold ends stays noted in an empty hold file, which no longer stops pruning but
 * spares that day (holdPruning), until it is kept.
 *
 * A hold file that can't be read right now keeps everything this start. One that is damaged is set aside, and one a
 * newer Tavora wrote is copied aside; either way this start keeps everything and writes a fresh hold, which clears
 * the normal way later (so cleanup never stops for good).
 */
export async function holdLeftovers(userData: string, filesRead: boolean, leftovers: Leftovers, options: HoldOptions = {}): Promise<HoldResult> {
  const file = path.join(userData, SWEEP_HOLD_FILE);
  const now = (options.now ?? new Date()).getTime();
  const log = options.log ?? (() => undefined);
  const dataHeld = options.dataHeld === true;
  const keepBackup = async (day: string): Promise<boolean> => {
    if (!options.backups) return true;
    try {
      await options.backups.keep(day);
      return true;
    } catch (error) {
      log(`keeping the backup ${day} for good failed; tried again at the next start: ${String(error)}`);
      return false;
    }
  };
  let held: { workspaces: string[]; panels: string[] } = { workspaces: [], panels: [] };
  let keepAll = !filesRead || dataHeld;
  let since: number | null = null;
  let backup: string | null = null;
  let lost = false;
  let bytes: Buffer | null;
  try {
    bytes = await readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return { keep: leftovers, news: null };
    bytes = null;
  }
  if (bytes) {
    const saved = parseHold(bytes);
    const newer = saved !== null && saved.version > SWEEP_HOLD_VERSION;
    if (newer) {
      await keepNewerCopy(file, saved.version, bytes);
      keepAll = true;
    }
    if (saved?.workspaces && saved.panels) {
      held = { workspaces: saved.workspaces, panels: saved.panels };
      if (!newer) {
        since = saved.since !== null && saved.since <= now + HOLD_MS ? saved.since : null;
        backup = saved.backup;
        lost = saved.lost;
      }
    } else {
      await setAside(file);
      keepAll = true;
    }
  }
  // First, while the hold still knows it: it may end just below.
  const unkept = backup !== null && !(await keepBackup(backup)) ? backup : null;
  const began = since;
  let news: HoldNews = null;
  let gone = new Set<string>();
  if (since !== null && now >= since + HOLD_MS && !dataHeld) {
    // The days are up: what it held is swept like any other leftover, at a start that keeps everything else too.
    gone = new Set([...held.workspaces, ...held.panels]);
    if (lost && (held.workspaces.some((id) => leftovers.workspaces.has(id)) || held.panels.some((id) => leftovers.panels.has(id)))) news = backup === null ? "ended-without-backup" : "ended";
    held = { workspaces: [], panels: [] };
    since = null;
    // One still to keep stays noted, also when a new hold begins right away.
    backup = unkept;
    lost = false;
  }
  const keep = (old: string[], left: ReadonlySet<string>) => new Set(keepAll ? [...old, ...[...left].filter((id) => !gone.has(id))] : old.filter((id) => left.has(id)));
  const result = { workspaces: keep(held.workspaces, leftovers.workspaces), panels: keep(held.panels, leftovers.panels) };
  if (result.workspaces.size === 0 && result.panels.size === 0) {
    // Nothing held any more. A backup to keep that couldn't be kept yet stays noted, dated so pruning goes on.
    if (unkept === null) await rm(file, { force: true });
    else await writeFileAtomic(file, JSON.stringify({ version: SWEEP_HOLD_VERSION, since: new Date(Math.min(began ?? now, now - HOLD_MS)).toISOString(), backup: unkept, lost: false, workspaces: [], panels: [] }));
    return { keep: result, news };
  }
  const begins = held.workspaces.length === 0 && held.panels.length === 0;
  const added = [...result.workspaces].some((id) => !held.workspaces.includes(id)) || [...result.panels].some((id) => !held.panels.includes(id));
  if (added || since === null) since = now;
  if (added && !filesRead) {
    lost = true;
    if (!dataHeld) news = "started";
  }
  let found: string | null = null;
  if (options.backups && backup === null && lost) {
    const ids = [...result.workspaces, ...result.panels];
    found = (await options.backups.listing(ids).catch(() => null)) ?? (begins && added && !filesRead ? await options.backups.newest().catch(() => null) : null);
    backup = found;
  }
  await writeFileAtomic(file, JSON.stringify({ version: SWEEP_HOLD_VERSION, since: new Date(since).toISOString(), backup, lost, workspaces: [...result.workspaces], panels: [...result.panels] }));
  if (found !== null) await keepBackup(found);
  return { keep: result, news };
}

/**
 * Runs at every start before any module session or store is opened. First it
 * carries out what Settings > Modules queued (applyPending). Then it moves
 * data saved before modules had owners (keyed by id alone) under its owner:
 * `tavora.` ids are Tavora's own, everything else was an unsigned local
 * module. A backup copied back by hand is moved too; data already under an
 * owner is never overwritten, and the old copy then stays where it is.
 */
export async function migrateModuleData(userData: string, log: (line: string) => void = () => undefined, blobRoot?: string, isLoaded: (owner: string, moduleId: string) => boolean = () => false): Promise<void> {
  await applyPending(userData, log, blobRoot, isLoaded);
  const ownerOf = (moduleId: string) => (moduleId.startsWith(OFFICIAL_PREFIX) ? OFFICIAL_OWNER : LOCAL_OWNER);

  const filesRoot = blobRoot ?? defaultFilesRoot(userData);
  for (const dataRoot of dataRoots(userData, blobRoot)) {
    for (const name of await readdir(dataRoot).catch(() => [] as string[])) {
      // Owners never contain a dot and module ids always do.
      if (!isModuleId(name)) continue;
      // The files folder can be the user's own (Pictures\Tavora): only a folder laid out as Tavora left it moves.
      if (dataRoot === filesRoot && !(await isOldFilesFolder(path.join(dataRoot, name)).catch(() => false))) continue;
      const target = path.join(dataRoot, ownerOf(name), name);
      if (await pathExists(target)) {
        log(`module data of ${name} is already under its owner; the old copy stays in ${path.basename(dataRoot)}/${name}`);
        continue;
      }
      await mkdir(path.dirname(target), { recursive: true });
      await rename(path.join(dataRoot, name), target);
    }
  }

  const partitions = path.join(userData, "Partitions");
  for (const name of await readdir(partitions).catch(() => [] as string[])) {
    const match = /^module:([a-z0-9.-]+)@([a-z0-9-]+)$/.exec(safeDecode(name));
    if (!match || !isModuleId(match[1]) || !isWorkspaceId(match[2])) continue;
    const [, moduleId, workspaceId] = match as unknown as [string, string, string];
    const target = path.join(partitions, partitionDirName(modulePartition(ownerOf(moduleId), moduleId, workspaceId)));
    if (await pathExists(target)) {
      log(`browser storage of ${moduleId} in ${workspaceId} is already under its owner; the old one stays`);
      continue;
    }
    await rename(path.join(partitions, name), target);
  }
}

/**
 * Whether `dir` is a module's files folder from before modules had owners: a real folder (no link or junction) holding
 * only workspace folders (and `_app`), real folders too, with nothing in them but files Tavora stored, at least one.
 */
async function isOldFilesFolder(dir: string): Promise<boolean> {
  const info = await lstat(dir).catch(() => null);
  if (!info?.isDirectory() || info.isSymbolicLink()) return false;
  let stored = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !(isWorkspaceId(entry.name) || entry.name === APP_DATA_DIR)) return false;
    for (const file of await readdir(path.join(dir, entry.name), { withFileTypes: true })) {
      if (!file.isFile() || !isOwnFile(file.name)) return false;
      stored++;
    }
  }
  return stored > 0;
}

/** Every (owner, module) that has settings, documents or files saved, in any workspace. */
export async function listModuleData(userData: string, blobRoot?: string): Promise<{ owner: string; moduleId: string }[]> {
  const found = new Map<string, { owner: string; moduleId: string }>();
  for (const root of [...dataRoots(userData, blobRoot), path.join(userData, 'read-only-files')]) {
    for (const owner of await readdir(root).catch(() => [] as string[])) {
      if (!isOwnerId(owner)) continue;
      for (const moduleId of await readdir(path.join(root, owner)).catch(() => [] as string[])) {
        if (isModuleId(moduleId)) found.set(`${owner}/${moduleId}`, { owner, moduleId });
      }
    }
  }
  return [...found.values()];
}

/**
 * The workspaces one owner's module keeps data in now (connected accounts, Q16): settings and documents, files, linked
 * read-only files, each a `<owner>/<module>/<workspace>` folder, and browser storage, its session's partition (which a
 * panel gets once it opened there, so it stands for the panel state too). What it shares across workspaces (`_app`)
 * is no workspace's. A few directory listings: no file is opened. Only folders Tavora made count, never a link.
 */
export async function workspacesWithModuleData(userData: string, owner: string, moduleId: string, blobRoot = defaultFilesRoot(userData)): Promise<string[]> {
  if (!isOwnerId(owner) || !isModuleId(moduleId)) return [];
  const found = new Set<string>();
  for (const root of [...ownRoots(userData), blobRoot]) {
    const dir = await ownPath(root, owner, moduleId);
    if (dir) for (const name of await ownFolders(dir, isWorkspaceId)) found.add(name);
  }
  for (const name of await readdir(path.join(userData, "Partitions")).catch(() => [] as string[])) {
    const match = /^module:([a-z0-9]+):([a-z0-9.-]+)@([a-z0-9-]+)$/.exec(safeDecode(name));
    if (match && match[1] === owner && match[2] === moduleId && isWorkspaceId(match[3])) found.add(match[3]);
  }
  return [...found];
}

/**
 * Deletes the settings, documents and files one owner's module saved, in every workspace,
 * and answers with the browser sessions it had, for the host to clear (their
 * folders go with the next start's cleanup, see applyPending). As deleteModuleData: only through folders Tavora
 * made, and in the files folder to the Recycle Bin, or only Tavora's files.
 */
export async function deleteModuleDataOf(userData: string, owner: string, moduleId: string, blobRoot = defaultFilesRoot(userData), trash?: Trash): Promise<string[]> {
  if (!isOwnerId(owner) || !isModuleId(moduleId)) throw new Error("invalid owner or module id");
  const moduleFolder = async (root: string) => {
    const ownerDir = await ownFolder(root, owner);
    return ownerDir ? ownFolder(ownerDir, moduleId) : null;
  };
  for (const root of [...ownRoots(userData), path.join(userData, "folder-access"), path.join(userData, "organize")]) {
    const dir = await moduleFolder(root);
    if (dir) await rm(dir, { recursive: true, force: true });
  }
  const files = await moduleFolder(blobRoot);
  if (files) {
    await removeFilesFolder(files, trash, async (dir) => {
      for (const name of await ownFolders(dir, (name) => isWorkspaceId(name) || name === APP_DATA_DIR)) await removeOwnFiles(path.join(dir, name));
      await rmdir(dir).catch(() => undefined);
    });
  }
  const partitions: string[] = [];
  for (const name of await readdir(path.join(userData, "Partitions")).catch(() => [] as string[])) {
    const match = /^module:([a-z0-9]+):([a-z0-9.-]+)@([a-z0-9-]+)$/.exec(safeDecode(name));
    if (match && match[1] === owner && match[2] === moduleId) partitions.push(modulePartition(owner, moduleId, match[3]!));
  }
  await queue(userData, { deletePartitions: partitions });
  return partitions;
}

interface PendingChanges {
  /** Local data to hand to the signed module of the same id: Settings > Modules, "Move data from the local copy". */
  moves?: { moduleId: string; to: string }[];
  /** Browser storage folders to remove once no session has them open. */
  deletePartitions?: string[];
}

const PENDING = "module-data-pending.json";

/**
 * The file of what waits for the next start. A file a newer Tavora wrote is copied aside first, and a damaged one set
 * aside (SavedFile); one that can't be read right now throws, so nothing queued is written over. Changes to it run one
 * at a time, each read and written in one turn, so two at once can't drop each other's.
 */
const pendingFile = (userData: string) => new SavedFile(path.join(userData, PENDING), SAVED_FILES[PENDING]);

/** What waits for the next start. */
async function readPending(userData: string): Promise<PendingChanges> {
  return parsePending(await pendingFile(userData).read());
}

function parsePending(saved: SavedRecord | null): PendingChanges {
  const parsed = (saved ?? {}) as PendingChanges;
  return {
    moves: (Array.isArray(parsed.moves) ? parsed.moves : []).filter((move) => isModuleId(move?.moduleId) && isOwnerId(move?.to) && move.to !== LOCAL_OWNER && move.to !== OFFICIAL_OWNER),
    deletePartitions: (Array.isArray(parsed.deletePartitions) ? parsed.deletePartitions : []).filter((name) => typeof name === "string" && /^persist:module:[a-z0-9]+:[a-z0-9.-]+@[a-z0-9-]+$/.test(name)),
  };
}

function queue(userData: string, change: PendingChanges): Promise<void> {
  return pendingFile(userData).update((saved) => {
    const pending = parsePending(saved);
    return {
      moves: [...(pending.moves ?? []), ...(change.moves ?? [])],
      deletePartitions: [...new Set([...(pending.deletePartitions ?? []), ...(change.deletePartitions ?? [])])],
    };
  });
}

/** The (owner, module) a queued `persist:module:<owner>:<module>@<workspace>` belongs to. */
function partitionModule(partition: string): { owner: string; moduleId: string } | null {
  const match = /^persist:module:([a-z0-9]+):([a-z0-9.-]+)@[a-z0-9-]+$/.exec(partition);
  return match ? { owner: match[1]!, moduleId: match[2]! } : null;
}

/**
 * The module is installed again: its browser storage, cleared when its data was deleted, holds what it saved since, so
 * the delete queued for the next start is called off.
 */
export function cancelPartitionDeletes(userData: string, owner: string, moduleId: string): Promise<void> {
  return pendingFile(userData).update(async (saved) => {
    const pending = parsePending(saved);
    const kept = (pending.deletePartitions ?? []).filter((partition) => {
      const of = partitionModule(partition);
      return of?.owner !== owner || of.moduleId !== moduleId;
    });
    if (kept.length === (pending.deletePartitions ?? []).length) return null;
    if (kept.length > 0 || (pending.moves ?? []).length > 0) return { moves: pending.moves ?? [], deletePartitions: kept };
    await rm(path.join(userData, PENDING), { force: true });
    return null;
  });
}

/**
 * Asks for a module's local data to move to its signed version at the next
 * start, when no session has either open. Only a deliberate press in Settings
 * > Modules does this, never an install (the decision log, S5 rule 3).
 */
export async function queueLocalDataMove(userData: string, moduleId: string, to: string): Promise<void> {
  if (!isModuleId(moduleId) || !isOwnerId(to) || to === LOCAL_OWNER || to === OFFICIAL_OWNER) throw new Error("invalid move");
  await queue(userData, { moves: [{ moduleId, to }] });
}

/**
 * Carries out what was queued, before any module session or store opens:
 * local data moves to the signed owner workspace by workspace (a workspace where the signed
 * module already saved something keeps its own data, and the local copy stays),
 * and deleted modules' browser storage folders go, unless their module is back (any way it came: a zip, the catalog, a
 * development folder): what it saved since is in that folder.
 */
async function applyPending(userData: string, log: (line: string) => void, blobRoot: string | undefined, isLoaded: (owner: string, moduleId: string) => boolean): Promise<void> {
  const pending = await readPending(userData);
  const partitions = path.join(userData, "Partitions");
  for (const { moduleId, to } of pending.moves ?? []) {
    for (const root of dataRoots(userData, blobRoot)) {
      // Only real folders with exactly these names move (never a link, never a folder that only matches in another case): the files root can be the user's own Pictures\Tavora.
      const from = await ownPath(root, LOCAL_OWNER, moduleId);
      if (!from) continue;
      for (const workspace of await readdir(from).catch(() => [] as string[])) {
        // The settings shared by every workspace (storage.app) move like a workspace's.
        if (!isWorkspaceId(workspace) && workspace !== APP_DATA_DIR) continue;
        const source = await ownFolder(from, workspace);
        if (!source) continue;
        const target = path.join(root, to, moduleId, workspace);
        if (await pathExists(target)) {
          log(`${moduleId} already has data in ${workspace}; its local data there stays`);
          continue;
        }
        await mkdir(path.dirname(target), { recursive: true });
        await rename(source, target);
      }
      // Gone unless a workspace kept its local data.
      await rmdir(from).catch(() => undefined);
    }
    for (const name of await readdir(partitions).catch(() => [] as string[])) {
      const match = /^module:local:([a-z0-9.-]+)@([a-z0-9-]+)$/.exec(safeDecode(name));
      if (!match || match[1] !== moduleId || !isWorkspaceId(match[2])) continue;
      const target = path.join(partitions, partitionDirName(modulePartition(to, moduleId, match[2])));
      if (!(await pathExists(target))) await rename(path.join(partitions, name), target);
    }
  }
  for (const partition of pending.deletePartitions ?? []) {
    const of = partitionModule(partition);
    if (of && isLoaded(of.owner, of.moduleId)) continue;
    await rm(path.join(partitions, partitionDirName(partition)), { recursive: true, force: true });
  }
  await rm(path.join(userData, PENDING), { force: true });
}

function safeDecode(name: string): string {
  try {
    return decodeURIComponent(name).toLowerCase();
  } catch {
    return name.toLowerCase();
  }
}
