import { apiReason } from "@tavora/module-schema";
import { createHash, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { cp, mkdir, open as openFile, rm, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { isOwnerId } from "@tavora/module-schema";
import { DATA_DIRS, PICTURE_DIRS } from "./backup";
import { CARRIED_FILES, carriedPath, holdsNothing } from "./cloud-copy-overlays";
import { copyKeys, keyFingerprint, lineMark, manifestMark, open, PART_ID_BYTES, partId, SEAL_OVERHEAD, seal, type CopyKeys } from "./copy-crypto";
import { lookCopyFile, removeCopyFile, writeCopyFile } from "./copy-files";
import { isDamaged, look, lookBytes, lookJson, lookNames, lookStat, unlessHeld, type Looked } from "./file-look";
import type { SavedRecord } from "./json";
import { renameHeld } from "./rename-held";
import { SAVED_FILES } from "./saved-file";
import { OWNER_RECORDS_FILE } from "./installer";
import { FILES_DIR } from "./module-files";
import { DATA_FILES } from "./saved-data";
import { sha256Hex } from "./hash";

// The cloud copy (decided 2026-10-19): one copy of the user's Tavora data per
// account, the same data as the daily backup, encrypted on this PC so only the
// user can read it (copy-crypto.ts). This is the engine: finding what changed,
// uploading it, downloading a copy into a staging folder and swapping it in.
// When it runs (at start, after changes, at close) and what the user sees is
// decided by the host. Where the copy is kept is a CopyStorage: Tavora's service
// (ServiceStorage, one copy per account) or a folder the user picks
// (copy-folder.ts, decided 2026-10-20). Either takes a new version only when this
// PC started from the current one, so a PC that missed an update gets a conflict
// instead of overwriting newer work.

/** The most a copy on the service may hold, as the service counts it (apps/api/src/cloud-copy.ts). A folder has no limit. */
export const COPY_LIMIT = 100 * 1024 * 1024;
/** Files are cut into parts of at most this much, before compression and sealing. */
export const PART_BYTES = 4 * 1024 * 1024;
/**
 * The least a part counts for against the limit. The same as MIN_PART_BYTES in apps/api/src/cloud-copy.ts (the service
 * counts a copy that way); cloud-copy-size.test.ts keeps the two equal.
 */
export const MIN_PART_BYTES = 1024;
/** The parts of files as the service counts them: each (an empty file is one) for its sealed size, at least MIN_PART_BYTES. */
export function countedParts(files: { size: number }[]): number {
  let total = 0;
  for (const { size } of files) {
    const parts = Math.max(1, Math.ceil(size / PART_BYTES));
    for (let index = 0; index < parts; index++) total += Math.max(MIN_PART_BYTES, Math.min(PART_BYTES, size - index * PART_BYTES) + SEAL_OVERHEAD);
  }
  return total;
}
/**
 * A copy's size as the service counts it, at most: the parts, and the sealed list, as large as it can be made of these
 * files (placeholders as long as a hash, a part id or a mark; the line a folder adds too). Never less than the service says.
 */
export function countedSize(files: { path: string; size: number }[]): number {
  const id = "0".repeat(64);
  const list = {
    v: 1,
    version: 4_000_000_000,
    base: 4_000_000_000,
    parent: 4_000_000_000,
    pictures: false,
    files: files.map((file) => ({ path: file.path, size: file.size, sha256: id, parts: Array.from({ length: Math.max(1, Math.ceil(file.size / PART_BYTES)) }, () => id) })),
    mark: id,
    line: Array.from({ length: LINE_LENGTH }, () => 4_000_000_000),
    lineMark: id,
  };
  return countedParts(files) + Buffer.byteLength(JSON.stringify(list)) + SEAL_OVERHEAD;
}
/** The most one upload of sealed parts holds, with each part's id and length. The service takes a little more. */
export const BATCH_BYTES = 8 * 1024 * 1024;
/** Part ids asked for in one download. */
const ASK_IDS = 2048;
/**
 * The most versions a folder manifest's line names: the saves it grew out of, nearest first. A PC that synced a version
 * further back than that is asked rather than taking the copy on its own.
 */
export const LINE_LENGTH = 256;
export const COPY_TIMEOUT_MS = 60_000;

/** Where a part of the copy lives on this PC: a data file, or a folder of them. */
export interface CopyRoot {
  /** The name in the copy, the same on every PC ("library.json", "module-data", …). */
  name: string;
  /** Where it is on this PC. */
  path: string;
  dir: boolean;
  /** Pictures are left out first when the copy would be too big. */
  picture: boolean;
  /** For a folder: which top-level entries belong to Tavora (the module files folder may be the user's own). */
  keep?: (name: string) => boolean;
  /**
   * For a file the copy carries inside another place (cloud-copy-overlays.ts): its path in the copy's list. Everywhere
   * else, in the state, the staging folder and the backups, it goes by `name`, as any other file of the data folder.
   */
  carried?: string;
}

/** Installed modules and who publishes them; without them the other PC would drop their panels. */
export const MODULE_ROOTS = { dir: "modules", records: OWNER_RECORDS_FILE } as const;

/**
 * What the copy holds: what the daily backup holds (backup.ts), plus the installed modules, so a
 * layout arrives with the modules its panels need. The module files folder may be anywhere. The overlay files go in
 * carried inside module-data (cloud-copy-overlays.ts); what each panel keeps of its own stays out.
 */
export function copyRoots(userData: string, moduleFiles: string): CopyRoot[] {
  return [
    ...[...DATA_FILES, MODULE_ROOTS.records].map((name) => ({ name, path: path.join(userData, name), dir: false, picture: false })),
    ...CARRIED_FILES.map((name) => ({ name, path: path.join(userData, name), dir: false, picture: false, carried: carriedPath(name) })),
    ...[...DATA_DIRS, MODULE_ROOTS.dir].map((name) => ({ name, path: path.join(userData, name), dir: true, picture: false })),
    ...PICTURE_DIRS.map((name) =>
      name === FILES_DIR ? { name, path: moduleFiles, dir: true, picture: true, keep: (entry: string) => isOwnerId(entry) } : { name, path: path.join(userData, name), dir: true, picture: true },
    ),
  ];
}

/** One file as this PC last synced it: what it was when read, and the parts it went up as. */
export interface SyncedFile {
  size: number;
  mtimeMs: number;
  sha256: string;
  /** Part ids, hex, in order. */
  parts: string[];
}

/** What this PC knows of the copy: the version it last took or uploaded, and its files then. */
export interface CopyState {
  version: number;
  /** False when that version left the pictures out to fit. */
  pictures: boolean;
  files: Record<string, SyncedFile>;
  /**
   * The user kept this PC's side over the copy (`version` is the copy's then): it counts as changed until an upload
   * succeeds, also when no file changed here. An older Tavora ignores it.
   */
  kept?: boolean;
  /**
   * This PC has seen a copy whose manifest seals its version (`version` or `base`): one uploaded from here or taken. From
   * then on, a manifest without either is an old one served again, not a copy of an older Tavora, and the check at
   * start treats it as older. An older Tavora ignores it (and drops it when it saves; then the check is as before).
   */
  sealed?: boolean;
  /**
   * This PC has seen a copy whose manifest carries its mark (Manifest.mark): one uploaded from here or taken. From then
   * on, a manifest without one is an older Tavora's or a part put in a manifest's place, and the check at start treats it
   * as older, as for `sealed`. An older Tavora ignores it (and drops it when it saves).
   */
  marked?: boolean;
  /**
   * This PC has seen a folder copy whose manifest carries its line (Manifest.line): one uploaded from here or taken. From
   * then on, a newest manifest without one (an older Tavora's) that doesn't say inside it was saved right on top of the
   * version this PC synced can't tell whether it grew out of it, and the check at start asks. An older Tavora ignores it
   * (and drops it when it saves).
   */
  listed?: boolean;
  /**
   * The user kept this PC's side over a newest list its key doesn't open (`version` is that list's, and `kept` is set): the
   * version this PC had followed before. Where that list can't be saved on top of, the save goes on top of this one, and
   * only when it is still the newest left (FolderStorage.makeRoom). An older Tavora ignores it.
   */
  keptFrom?: number;
  /**
   * Which key `files` were synced with (copy-crypto.ts `keyFingerprint`). Under another key their part ids mean nothing, so
   * an upload with it sends every file again. A state without it (an older Tavora's) can't tell, and counts as the same.
   */
  keyId?: string;
}

export const EMPTY_STATE: CopyState = { version: 0, pictures: true, files: {} };

/** The manifest, sealed before it leaves: every file's path, size, hash and parts. */
interface Manifest {
  v: 1;
  /** The version it was saved as, where the PC picks it (a folder); the service numbers its own. */
  version?: number;
  /**
   * Where the service numbers versions: the version it was saved on top of, so an older manifest can't pose as
   * a newer one there either. Copies saved before Tavora sealed it have none.
   */
  base?: number;
  /**
   * In a folder: the version it was saved on top of, which its file name says too, unchecked. Not `base`: an older Tavora
   * reads that as the service's and would refuse a folder's copy that two PCs saved at once.
   */
  parent?: number;
  /** False when pictures were left out to fit; a restore keeps this PC's pictures then. */
  pictures: boolean;
  files: { path: string; size: number; sha256: string; parts: string[] }[];
  /**
   * The manifest's mark over the rest (copy-crypto.ts `manifestMark`): Tavora wrote this as a manifest, rather than a part
   * being put in its place. Manifests of an older Tavora have none; it ignores this one.
   */
  mark?: string;
  /**
   * In a folder: the versions this one grew out of, nearest first (`parent`, then the line of the list `parent` is), at
   * most LINE_LENGTH. Whether a copy follows the version a PC last synced is told by this, never by file names, which
   * anyone who can write the folder may change, and which clean-up and sync apps take away or bring late. An older Tavora
   * ignores it.
   */
  line?: number[];
  /** The mark over `line` and `mark` (copy-crypto.ts `lineMark`): not under `mark`, which an older Tavora checks. */
  lineMark?: string;
}

/** What a manifest's mark covers, in a fixed order. Never more: an older Tavora checks the mark over just these. */
const markedFields = (manifest: Manifest): string =>
  JSON.stringify([manifest.v, manifest.version ?? null, manifest.base ?? null, manifest.parent ?? null, manifest.pictures, manifest.files.map((file) => [file.path, file.size, file.sha256, file.parts])]);

/** What the line's mark covers: the manifest's own mark (so everything else it says), and the line. */
const lineFields = (manifest: Manifest): string => JSON.stringify([manifest.mark ?? null, manifest.line ?? null]);

const HEX_ID = /^[0-9a-f]{64}$/;
const isVersion = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** The same text, compared in a time that doesn't tell how much of it matched. */
function sameMark(found: unknown, right: string): boolean {
  const mark = typeof found === "string" ? Buffer.from(found) : Buffer.alloc(0);
  const expected = Buffer.from(right);
  return mark.length === expected.length && timingSafeEqual(mark, expected);
}

/**
 * A line as a folder manifest saved on top of `parent` must have it: versions below `parent`, going down, `parent` first.
 * Any length: a later Tavora may keep a longer one.
 */
function wellFormedLine(line: unknown, parent: number | undefined): line is number[] {
  if (!Array.isArray(line) || parent === undefined) return false;
  if (!line.every((version, index) => isVersion(version) && version >= 1 && (index === 0 || version < (line[index - 1] as number)))) return false;
  // A first save (on top of nothing) grew out of nothing.
  return parent === 0 ? line.length === 0 : line[0] === parent;
}

/**
 * A sealed manifest, opened and checked: it opens with the key, is a list, and its mark (when it has one) is right, and so
 * is its line's. Throws "damaged" otherwise. `marked` says whether it has a mark; one without is an older Tavora's, or a
 * part in its place, and whatever line it says is left aside. `listed` says whether it has a line, under a right mark.
 */
export function openManifest(keys: CopyKeys, sealed: Uint8Array): { manifest: Manifest; marked: boolean; listed: boolean } {
  let manifest: Manifest;
  try {
    manifest = JSON.parse(open(keys, sealed).toString("utf8")) as Manifest;
  } catch {
    // Sealed with another key: the recovery key typed in is not this copy's, or the copy was changed.
    throw new CopyError("damaged", "the copy could not be opened with this key");
  }
  if (typeof manifest !== "object" || manifest === null || manifest.v !== 1 || !Array.isArray(manifest.files)) throw new CopyError("damaged", "the copy's list is off");
  const wellFormed = manifest.files.every(
    (file) =>
      typeof file === "object" &&
      file !== null &&
      typeof file.path === "string" &&
      Number.isSafeInteger(file.size) &&
      file.size >= 0 &&
      typeof file.sha256 === "string" &&
      HEX_ID.test(file.sha256) &&
      Array.isArray(file.parts) &&
      file.parts.length > 0 &&
      file.parts.every((id) => typeof id === "string" && HEX_ID.test(id)),
  );
  if (!wellFormed) throw new CopyError("damaged", "the copy's list is off");
  if (manifest.version !== undefined && (!isVersion(manifest.version) || manifest.version < 1)) throw new CopyError("damaged", "the copy's list is off");
  if (manifest.parent !== undefined && (!isVersion(manifest.parent) || manifest.version === undefined || manifest.parent >= manifest.version)) throw new CopyError("damaged", "the copy's list is off");
  if (manifest.mark === undefined) {
    // Without a mark a line says nothing: a part could hold any.
    const { line: _line, lineMark: _lineMark, ...unmarked } = manifest;
    return { manifest: unmarked, marked: false, listed: false };
  }
  if (!sameMark(manifest.mark, manifestMark(keys, markedFields(manifest)))) throw new CopyError("damaged", "the copy's list is not one Tavora wrote");
  if (manifest.line === undefined && manifest.lineMark === undefined) return { manifest, marked: true, listed: false };
  if (!wellFormedLine(manifest.line, manifest.parent) || !sameMark(manifest.lineMark, lineMark(keys, lineFields(manifest)))) throw new CopyError("damaged", "the copy's list is not one Tavora wrote");
  return { manifest, marked: true, listed: true };
}

/** The check a storage cleans up by, with these keys. */
function checkWith(keys: CopyKeys): ManifestCheck {
  return (sealed) => {
    try {
      const { manifest, marked, listed } = openManifest(keys, sealed);
      return {
        ...(manifest.version !== undefined ? { version: manifest.version } : {}),
        ...(manifest.parent !== undefined ? { parent: manifest.parent } : {}),
        marked,
        ...(listed ? { line: manifest.line! } : {}),
        parts: manifestParts(manifest),
      };
    } catch {
      return null;
    }
  };
}

/** Every part a manifest uses, once each, in order. */
export const manifestParts = (manifest: Pick<Manifest, "files">): string[] => [...new Set(manifest.files.flatMap((file) => file.parts))];

/**
 * Checks one of the manifests a storage keeps, with the key: what it says about itself and which parts it uses, or null
 * when it isn't one this key opens (or its mark is off). The folder cleans up by this, never by what is outside the seal.
 */
export type ManifestCheck = (sealed: Uint8Array) => { version?: number; parent?: number; marked: boolean; line?: number[]; parts: string[] } | null;

export class CopyError extends Error {
  constructor(
    readonly reason: "signed-out" | "unreachable" | "unavailable" | "too-many" | "damaged" | "failed" | "no-folder" | "folder-locked" | "not-arrived" | "older",
    message: string = reason,
  ) {
    super(message);
  }
}

/**
 * In a folder, the newest manifest can't be used with this key, though earlier ones open with it: junk put on top, a list
 * changed on the way, or one sealed with the key from before Start over. It isn't taken ("older": the user is asked); they
 * may keep this PC's side, which saves on top of `version` (CopySync.keep).
 */
export class NewestUnreadable extends CopyError {
  constructor(readonly version: number) {
    super("older", "the newest list in the folder doesn't open with this key, though earlier ones do");
  }
}

export type UploadResult =
  | { status: "uploaded"; state: CopyState; pictures: boolean; size: number }
  | { status: "unchanged" }
  /** Another PC saved a newer version (0: the copy was deleted) since this PC last synced. */
  | { status: "conflict"; version: number }
  /** Too big even without pictures. */
  | { status: "too-big"; size: number };

const SAFE_SEGMENT = /^[^\\/:*?"<>|\u0000-\u001f]+$/;

/** A path from a manifest, checked before anything is written: relative, under one of the roots, no "..". */
export function safeCopyPath(value: unknown, roots: CopyRoot[]): string | null {
  if (typeof value !== "string" || value.length > 1024) return null;
  const segments = value.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === ".." || !SAFE_SEGMENT.test(segment))) return null;
  const root = roots.find((candidate) => candidate.name === segments[0]);
  // A carried file is named in the list only by where it is carried (copyPathIn).
  if (!root || root.carried !== undefined || root.dir !== segments.length > 1) return null;
  if (root.keep && !root.keep(segments[1]!)) return null;
  return value;
}

/** Where a file of the copy goes on this PC, by its name here (a carried one by its own name): null when it may go nowhere. */
export function localCopyPath(value: unknown, roots: CopyRoot[]): string | null {
  const carried = roots.find((root) => root.carried !== undefined && root.carried === value);
  return carried ? carried.name : safeCopyPath(value, roots);
}

/** The path a file of this PC (by its name here) has in the copy's list. */
export function copyPathIn(name: string, roots: CopyRoot[]): string {
  return roots.find((root) => root.carried !== undefined && root.name === name)?.carried ?? name;
}

interface Found {
  path: string;
  file: string;
  size: number;
  mtimeMs: number;
  picture: boolean;
}

/** Whether a file is there. One that is held stops the work (file-look.ts). */
async function exists(target: string): Promise<boolean> {
  return unlessHeld(await lookStat(target)) !== null;
}

/** A folder's names; empty when it isn't there. One that is held stops the work. */
async function namesIn(dir: string): Promise<string[]> {
  return unlessHeld(await lookNames(dir)) ?? [];
}

/** A file's SHA-256, read a piece at a time. */
export async function fileSha256(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** Every file the copy would hold right now, by its path in the copy. Temp files of a write in progress are left out. */
export async function scanCopy(roots: CopyRoot[]): Promise<Found[]> {
  const found: Found[] = [];
  // What an older Tavora carried for a file this one keeps in its own place (settleCarried): never a file of its own.
  const carried = new Set(roots.flatMap((root) => (root.carried !== undefined ? [root.carried] : [])));
  const walk = async (root: CopyRoot, dir: string, prefix: string, top: boolean) => {
    // What can't be read right now stops the scan: left out, it would be gone from the copy on every PC.
    for (const name of (await namesIn(dir)).sort()) {
      if (name.endsWith(".tmp") || !SAFE_SEGMENT.test(name)) continue;
      if (top && root.keep && !root.keep(name)) continue;
      const file = path.join(dir, name);
      const info = unlessHeld(await lookStat(file));
      if (!info) continue;
      if (info.isDirectory()) await walk(root, file, `${prefix}/${name}`, false);
      else if (info.isFile() && !carried.has(`${prefix}/${name}`)) found.push({ path: `${prefix}/${name}`, file, size: info.size, mtimeMs: info.mtimeMs, picture: root.picture });
    }
  };
  for (const root of roots) {
    if (root.dir) await walk(root, root.path, root.name, true);
    else {
      const info = unlessHeld(await lookStat(root.path));
      if (info?.isFile()) found.push({ path: root.name, file: root.path, size: info.size, mtimeMs: info.mtimeMs, picture: false });
    }
  }
  return found;
}

/**
 * Whether anything in the copy's files changed since this PC last synced (by size and date; cheap enough to run often),
 * so a newer copy isn't taken without asking. A carried file this PC never synced that holds nothing the user made (only
 * a game window size, say) doesn't count: the copy's takes its place, with this PC's own parts kept.
 */
export async function hasLocalChanges(roots: CopyRoot[], state: CopyState): Promise<boolean> {
  // A copy that left the pictures out does not count them as changes.
  const found = (await scanCopy(roots)).filter((file) => state.pictures || !file.picture);
  const counted: Found[] = [];
  for (const file of found) if (!(await unsyncedAndEmpty(file, roots, state))) counted.push(file);
  // A state an older Tavora saved names the carried files where it kept them, in module-data (until settleCarried): they
  // are compared there.
  for (const root of roots) {
    if (root.carried === undefined || state.files[root.carried] === undefined) continue;
    const file = path.join(path.dirname(root.path), ...root.carried.split("/"));
    const info = unlessHeld(await lookStat(file));
    if (info?.isFile()) counted.push({ path: root.carried, file, size: info.size, mtimeMs: info.mtimeMs, picture: false });
  }
  return !sameAsSynced(counted, state);
}

/** A carried file this PC never synced that holds nothing the user made. One that is busy stops the work; a damaged one counts. */
async function unsyncedAndEmpty(file: Found, roots: CopyRoot[], state: CopyState): Promise<boolean> {
  if (state.files[file.path] !== undefined || !roots.some((root) => root.carried !== undefined && root.name === file.path)) return false;
  const saved = await lookJson(file.file);
  if (isDamaged(saved)) return false;
  const value = unlessHeld(saved);
  return value !== null && holdsNothing(file.path, value);
}

/** Whether these files are, by size and date, exactly the ones this PC last synced. */
function sameAsSynced(found: Found[], state: CopyState): boolean {
  return (
    state.version > 0 &&
    state.kept !== true &&
    found.length === Object.keys(state.files).length &&
    found.every((file) => {
      const synced = state.files[file.path];
      return synced !== undefined && synced.size === file.size && synced.mtimeMs === file.mtimeMs;
    })
  );
}

/** The copy as its storage has it. */
export interface RemoteCopy {
  version: number;
  size: number;
  updatedAt: string;
}

export type SwapAnswer =
  | { status: "saved"; version: number; size: number }
  | { status: "conflict"; version: number }
  | { status: "missing-parts" }
  | { status: "too-big"; size?: number };

/**
 * Where the copy is kept: Tavora's service (ServiceStorage) or a folder the user picks (copy-folder.ts).
 * It only ever holds sealed parts and a sealed manifest; everything else happens in CloudCopy.
 */
export interface CopyStorage {
  /** The most a copy may hold here, or null for no limit. Pictures are left out first to fit. */
  readonly limit: number | null;
  /** Parts that are missing may still be on their way (a synced folder), rather than lost. */
  readonly arrivesLate: boolean;
  /** The current copy, or null when there is none. */
  remote(): Promise<RemoteCopy | null>;
  /**
   * The current version and its sealed manifest, or null when there is none. A folder also says which version its file
   * name says it was saved on top of (`base`): a marked manifest has to say the same inside. And, for a manifest of an older
   * Tavora that has no line inside, whether the file names lead back to `known` (`follows`, copy-folder.ts): only such a
   * manifest is ever judged by them.
   */
  manifest(known?: number): Promise<{ version: number; base?: number; sealed: Uint8Array; follows?: boolean } | null>;
  /**
   * A folder only: the sealed manifests kept besides the current one, newest first, all of them (those it can read now;
   * one it can't is skipped). Asked only when the current one has no mark, to see whether this storage holds marked
   * ones: whoever can write the folder may put any number of files before them, so there is no cap.
   */
  earlierManifests?(): AsyncIterable<Uint8Array>;
  /**
   * A folder only: every manifest, newest first, by the version its name says, each read only when asked (null when it
   * can't be read now). The name only points to it: what it is, is what its seal says.
   */
  lists?(): AsyncIterable<{ version: number; read: () => Promise<Uint8Array | null> }>;
  /** Stores parts it does not have yet. */
  putParts(parts: { id: Buffer; data: Buffer }[]): Promise<void>;
  /** A folder only: which of these parts aren't there (another PC's clean-up took them, or they never arrived). */
  missingParts?(ids: string[]): Promise<string[]>;
  /**
   * A folder only: the version to save on top of instead of `base` (a list put there that this PC's key doesn't open, which
   * it doesn't climb on), or null when the user has to choose first. `followed` is CopyState `keptFrom`.
   */
  makeRoom?(base: number, followed: number | undefined, check: ManifestCheck): Promise<number | null>;
  /** Some of the asked parts, at least one when any of them is there. */
  getParts(ids: string[]): Promise<{ id: string; data: Uint8Array }[]>;
  /**
   * The version a new manifest gets when saved on top of `base`, sealed into it; null when the storage
   * numbers versions itself (the service), so the manifest can't know its own.
   */
  nextVersion(base: number): number | null;
  /**
   * Makes the manifest with these parts the new version, if the copy is still at `base`. `check` opens the manifests kept
   * there, for a storage that cleans up after itself (a folder).
   */
  swap(base: number, version: number | null, ids: string[], sealed: Uint8Array, check?: ManifestCheck): Promise<SwapAnswer>;
  /** Deletes the copy. */
  remove(): Promise<void>;
}

export interface ServiceStorageOptions {
  /** The account service, ending in /v1/account. */
  baseUrl: string;
  fetch: typeof fetch;
  /** The sign-in token, or null when signed out. */
  token: () => string | null;
  /** The account signed in now (sign-in.ts accountIdOf), which `forAccount` checks each request against. */
  account?: () => string | null;
  timeoutMs?: number;
}

/** The copy on Tavora's service, one per account (apps/api/src/cloud-copy.ts). */
export class ServiceStorage implements CopyStorage {
  readonly limit = COPY_LIMIT;
  readonly arrivesLate = false;

  constructor(
    private readonly options: ServiceStorageOptions,
    /** Set by `forAccount`: the account every request has to be for, null for none. */
    private readonly who?: string | null,
  ) {}

  /**
   * This copy for `who` only, the account signed in when an upload or download starts: once another account, or none, is
   * signed in, each of its requests is refused (signed-out), so nothing it sends ever goes out with another account's token.
   */
  forAccount(who: string | null): ServiceStorage {
    return new ServiceStorage(this.options, who);
  }

  private async request(method: string, route: string, body?: Uint8Array): Promise<Response> {
    const token = this.options.token();
    if (!token) throw new CopyError("signed-out");
    if (this.who !== undefined && (this.who === null || this.options.account?.() !== this.who)) throw new CopyError("signed-out");
    let response: Response;
    try {
      response = await this.options.fetch(`${this.options.baseUrl}/copy${route}`, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/octet-stream" } : {}) },
        ...(body ? { body: Uint8Array.from(body) } : {}),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? COPY_TIMEOUT_MS),
      });
    } catch {
      throw new CopyError("unreachable");
    }
    if (response.status === 401) throw new CopyError("signed-out");
    if (response.status === 429) throw new CopyError("too-many");
    if (response.status === 503) throw new CopyError("unavailable");
    return response;
  }

  private async fail(response: Response): Promise<never> {
    const reason = ((await response.json().catch(() => null)) as { reason?: unknown } | null)?.reason;
    throw new CopyError("failed", `the service answered ${response.status}${typeof reason === "string" ? ` (${reason})` : ""}`);
  }

  async remote(): Promise<RemoteCopy | null> {
    const response = await this.request("GET", "");
    if (!response.ok) return this.fail(response);
    const copy = ((await response.json()) as { copy?: unknown }).copy as Record<string, unknown> | null | undefined;
    if (!copy) return null;
    if (typeof copy.version !== "number" || typeof copy.size !== "number" || typeof copy.updatedAt !== "string") throw new CopyError("failed", "the service's answer was off");
    return { version: copy.version, size: copy.size, updatedAt: copy.updatedAt };
  }

  async manifest(): Promise<{ version: number; sealed: Uint8Array } | null> {
    const response = await this.request("GET", "/manifest");
    if (response.status === 404) return null;
    if (!response.ok) return this.fail(response);
    const version = Number(response.headers.get("x-copy-version"));
    if (!Number.isInteger(version) || version < 1) throw new CopyError("failed", "the copy has no version");
    return { version, sealed: new Uint8Array(await response.arrayBuffer()) };
  }

  async putParts(parts: { id: Buffer; data: Buffer }[]): Promise<void> {
    if (parts.length === 0) return;
    // Each part: its id, its length (4 bytes, big-endian) and its bytes.
    const body = Buffer.concat(
      parts.flatMap((part) => {
        const length = Buffer.alloc(4);
        length.writeUInt32BE(part.data.length);
        return [part.id, length, part.data];
      }),
    );
    const response = await this.request("POST", "/parts", body);
    if (response.status === 413) throw new CopyError("failed", "too-big");
    if (!response.ok) return this.fail(response);
  }

  async getParts(ids: string[]): Promise<{ id: string; data: Uint8Array }[]> {
    const answer = await this.request("POST", "/parts/get", Buffer.concat(ids.map((id) => Buffer.from(id, "hex"))));
    if (!answer.ok) return this.fail(answer);
    const body = Buffer.from(await answer.arrayBuffer());
    const parts: { id: string; data: Uint8Array }[] = [];
    let at = 0;
    while (at + PART_ID_BYTES + 4 <= body.length) {
      const id = body.subarray(at, at + PART_ID_BYTES).toString("hex");
      const length = body.readUInt32BE(at + PART_ID_BYTES);
      parts.push({ id, data: body.subarray(at + PART_ID_BYTES + 4, at + PART_ID_BYTES + 4 + length) });
      at += PART_ID_BYTES + 4 + length;
    }
    return parts;
  }

  /** The service numbers versions itself (never reusing one after a delete). */
  nextVersion(): null {
    return null;
  }

  async swap(base: number, _version: number | null, ids: string[], sealed: Uint8Array): Promise<SwapAnswer> {
    const body = Buffer.alloc(8 + ids.length * PART_ID_BYTES + sealed.length);
    body.writeUInt32BE(base, 0);
    body.writeUInt32BE(ids.length, 4);
    ids.forEach((id, index) => Buffer.from(id, "hex").copy(body, 8 + index * PART_ID_BYTES));
    Buffer.from(sealed).copy(body, 8 + ids.length * PART_ID_BYTES);
    const response = await this.request("PUT", "", body);
    const answer = (await response.json().catch(() => null)) as { reason?: unknown; version?: unknown; size?: unknown } | null;
    const reason = apiReason(answer);
    if (response.ok && typeof answer?.version === "number" && typeof answer.size === "number") return { status: "saved", version: answer.version, size: answer.size };
    if (response.status === 409 && answer && reason === "copy-changed" && typeof answer.version === "number") return { status: "conflict", version: answer.version };
    if (response.status === 409 && reason === "missing-parts") return { status: "missing-parts" };
    if (response.status === 413) return { status: "too-big", ...(typeof answer?.size === "number" ? { size: answer.size } : {}) };
    return this.fail(response);
  }

  /** Removes the copy from the service (Delete cloud copy). This PC's data stays. */
  async remove(): Promise<void> {
    const response = await this.request("DELETE", "");
    if (!response.ok) return this.fail(response);
  }
}

/** The engine: what changed goes up sealed, a copy comes down checked. Where it is kept is up to the storage. */
export class CloudCopy {
  constructor(
    readonly storage: CopyStorage,
    /** Tests only: a shorter line than LINE_LENGTH, so going past it takes a few saves. */
    private readonly options: { lineLength?: number } = {},
  ) {}

  remote(): Promise<RemoteCopy | null> {
    return this.storage.remote();
  }

  /** Removes the copy (Delete cloud copy). This PC's data stays. */
  remove(): Promise<void> {
    return this.storage.remove();
  }

  /**
   * Uploads what changed since `state` and makes it the copy's new version. Unchanged files are not read
   * again, and parts the copy already has are not sent again. Returns the state to keep on success.
   * `progress` hears how much of what changed is read and sent so far.
   */
  async upload(copyKey: Uint8Array, roots: CopyRoot[], last: CopyState, progress?: (done: number, total: number) => void): Promise<UploadResult> {
    const keys = copyKeys(copyKey);
    const keyId = keyFingerprint(copyKey);
    // Synced under another key: none of its parts are this key's. A second safeguard: taking another key already writes
    // the empty state before the key changes (CopySync.enterOtherKey).
    const synced = last.keyId !== undefined && last.keyId !== keyId ? { ...last, files: {} } : last;
    // Kept over a list put there that the key doesn't open (FolderStorage.makeRoom): on top of where this PC was before, when
    // nothing else came meanwhile; otherwise the user chooses.
    const base = this.storage.makeRoom ? await this.storage.makeRoom(synced.version, synced.keptFrom, checkWith(keys)) : synced.version;
    if (base === null) return { status: "conflict", version: (await this.storage.remote())?.version ?? 0 };
    const state = base === synced.version ? synced : { ...synced, version: base, kept: true };
    const limit = this.storage.limit;
    let found = await scanCopy(roots);
    let pictures = true;
    // Counted as the service does, so what fits here fits there too.
    let total = countedSize(found);
    if (limit !== null && total > limit) {
      found = found.filter((file) => !file.picture);
      pictures = false;
      total = countedSize(found);
      if (total > limit) return { status: "too-big", size: total };
    }
    if (pictures === state.pictures && sameAsSynced(found, state)) return { status: "unchanged" };
    /** The line a folder manifest saved on top of `state.version` gets, once worked out. */
    let line: number[] | undefined;

    const attempt = async (known: Set<string>): Promise<UploadResult | "missing-parts"> => {
      const files: Record<string, SyncedFile> = {};
      let batch: { id: Buffer; data: Buffer }[] = [];
      let batchBytes = 0;
      const sent = new Set(known);
      const flush = async () => {
        await this.storage.putParts(batch);
        batch = [];
        batchBytes = 0;
      };
      const unchanged = (file: Found) => {
        const synced = state.files[file.path];
        return synced !== undefined && synced.size === file.size && synced.mtimeMs === file.mtimeMs && synced.parts.every((id) => known.has(id));
      };
      const work = found.reduce((sum, file) => sum + (unchanged(file) ? 0 : file.size), 0);
      let done = 0;
      progress?.(0, work);
      for (const file of found) {
        if (unchanged(file)) {
          files[file.path] = state.files[file.path]!;
          continue;
        }
        const content = unlessHeld(await lookBytes(file.file));
        if (content === null) continue; // gone since the scan; the next sync sees it
        const parts: string[] = [];
        // An empty file is one empty part.
        for (let index = 0; index < Math.max(1, Math.ceil(content.length / PART_BYTES)); index++) {
          const plain = content.subarray(index * PART_BYTES, (index + 1) * PART_BYTES);
          const id = partId(keys, plain);
          const hex = id.toString("hex");
          parts.push(hex);
          if (sent.has(hex)) continue;
          sent.add(hex);
          const data = seal(keys, plain);
          // Sent before this part would take the upload past what the service accepts.
          const framed = PART_ID_BYTES + 4 + data.length;
          if (batch.length > 0 && batchBytes + framed > BATCH_BYTES) await flush();
          batch.push({ id, data });
          batchBytes += framed;
        }
        files[file.path] = { size: content.length, mtimeMs: file.mtimeMs, sha256: sha256Hex(content), parts };
        done += file.size;
        progress?.(Math.min(done, work), work);
      }
      await flush();

      // Where the PC picks the version, it goes inside the sealed manifest too, so an older manifest can't pose as a newer one.
      // Where the service picks it, the version this one follows goes in instead.
      // In a folder, the version it was saved on top of goes in too, so its file name can't say another. The mark goes over
      // all of it, so a part can't pose as a manifest.
      // A folder's line, the versions it grows out of, goes under a mark of its own (lineMark), after the mark.
      const version = this.storage.nextVersion(state.version);
      const manifest: Manifest = {
        v: 1,
        ...(version !== null ? { version, parent: state.version } : { base: state.version }),
        pictures,
        files: Object.entries(files).map(([name, file]) => ({ path: copyPathIn(name, roots), size: file.size, sha256: file.sha256, parts: file.parts })),
      };
      manifest.mark = manifestMark(keys, markedFields(manifest));
      if (version !== null) {
        manifest.line = line ??= await this.lineBelow(keys, state.version, state.kept === true ? state.keptFrom : undefined);
        manifest.lineMark = lineMark(keys, lineFields(manifest));
      }
      const sealed = seal(keys, Buffer.from(JSON.stringify(manifest)));
      const ids = manifestParts(manifest);
      const answer = await this.storage.swap(state.version, version, ids, sealed, checkWith(keys));
      if (answer.status === "saved")
        return { status: "uploaded", state: { version: answer.version, pictures, files, sealed: true, marked: true, ...(version !== null ? { listed: true } : {}), keyId }, pictures, size: answer.size };
      if (answer.status === "conflict") return { status: "conflict", version: answer.version };
      if (answer.status === "too-big") return { status: "too-big", size: answer.size ?? total };
      return "missing-parts";
    };

    // Parts of the last synced version are in the copy; if some went missing anyway, send everything once more.
    const send = async (): Promise<UploadResult> => {
      const first = await attempt(new Set(Object.values(state.files).flatMap((file) => file.parts)));
      if (first !== "missing-parts") return first;
      const second = await attempt(new Set());
      if (second === "missing-parts") throw new CopyError("failed", "parts went missing twice");
      return second;
    };
    const result = await send();
    // The service counted more than this PC did: once more without the pictures (the parts already sent are swept later).
    if (result.status === "too-big" && pictures && found.some((file) => file.picture)) {
      found = found.filter((file) => !file.picture);
      pictures = false;
      total = countedSize(found);
      return send();
    }
    return result;
  }

  /** Whether the storage keeps marked manifests besides the current one (a folder; the service keeps only one). */
  private async holdsMarked(keys: CopyKeys): Promise<boolean> {
    if (!this.storage.earlierManifests) return false;
    // Only one that opens with the key and has a right mark counts; the first ends the look.
    for await (const sealed of this.storage.earlierManifests()) if (checkWith(keys)(sealed)?.marked === true) return true;
    return false;
  }

  /** Whether the storage keeps manifests with a line besides the current one (a folder). The first ends the look. */
  private async holdsListed(keys: CopyKeys): Promise<boolean> {
    if (!this.storage.earlierManifests) return false;
    for await (const sealed of this.storage.earlierManifests()) if (checkWith(keys)(sealed)?.line !== undefined) return true;
    return false;
  }

  /**
   * Down from `from` through the parents sealed in the storage's lists, to the first list with a line: the versions passed,
   * then that line, at most `length` (more is never assumed). Each list is found by the version its name says and taken
   * only by what its seal says: it has to open with the key, be marked (a part can hold anything shaped like a list, but
   * never a mark) and say that version inside. Read one at a time, newest first, and only the ones on the way; it stops at
   * `until` (once at or below it, the question is answered), and where no list says more (gone, not this key's, or
   * misnamed). `found`: `from`'s own list was there.
   */
  private async walkDown(keys: CopyKeys, from: number, length: number, until = 0): Promise<{ line: number[]; found: boolean }> {
    const line = [from];
    let found = false;
    if (!this.storage.lists) return { line, found };
    let at = from;
    for await (const list of this.storage.lists()) {
      if (line.length >= length || at <= until) break;
      if (list.version > at) continue;
      // Names go down: none further on is named for it.
      if (list.version < at) break;
      const sealed = await list.read();
      const checked = sealed ? checkWith(keys)(sealed) : null;
      if (!checked?.marked || checked.version !== at) continue;
      if (at === from) found = true;
      if (checked.line) {
        line.push(...checked.line);
        break;
      }
      if (!checked.parent) break;
      line.push(checked.parent);
      at = checked.parent;
    }
    return { line: line.slice(0, length), found };
  }

  /**
   * The line of a folder manifest saved on top of `base`: `base`, then the versions `base` grew out of, as its own list
   * says inside its seal, at most LINE_LENGTH. `base`'s list is the newest one when the save can go through at all. A list of
   * an older Tavora has no line, but a marked one seals its parent: the line goes on through those (walkDown). It stops
   * where none does (gone, or not this key's): a PC that synced further back is asked. Never by file names. Kept over a
   * list the key doesn't open (`keptFrom`, CopyState), the line goes on from where this PC was before, so the PCs there
   * follow this save.
   */
  private async lineBelow(keys: CopyKeys, base: number, keptFrom: number | undefined): Promise<number[]> {
    if (base === 0) return [];
    const length = this.options.lineLength ?? LINE_LENGTH;
    const below = await this.walkDown(keys, base, length);
    if (below.found || keptFrom === undefined || keptFrom >= base) return below.line;
    return [base, ...(await this.walkDown(keys, keptFrom, length - 1)).line];
  }

  /**
   * Whether a folder's newest list grew out of `synced`. One with a line: when `synced` is in it. Beyond the line nothing is
   * assumed: a PC that synced further back is asked. One of an older Tavora (no line) seals its parent: down through the
   * parents sealed in the lists below it, to the first with a line (walkDown), as far as a line goes, `synced` is passed or
   * not. Where they don't tell (a list gone, not this key's, or further back than a line goes), once this PC has seen lists
   * with a line, or the folder holds one, it can't tell, and asks; before that, the file names tell, as they did (`byNames`).
   */
  private async grewFrom(keys: CopyKeys, { manifest, marked, listed }: ReturnType<typeof openManifest>, synced: number, byNames: boolean | undefined, seen: Pick<CopyState, "listed">): Promise<boolean> {
    if (listed) return manifest.line!.includes(synced);
    if (marked && manifest.parent === synced) return true;
    const length = this.options.lineLength ?? LINE_LENGTH;
    if (marked && manifest.parent !== undefined && (await this.walkDown(keys, manifest.parent, length, synced)).line.includes(synced)) return true;
    if (seen.listed === true || (await this.holdsListed(keys))) return false;
    return byNames !== false;
  }

  /**
   * Puts parts of this PC's last synced version back where they went missing (a folder: another PC's clean-up took them
   * before that PC had this version's manifest), from this PC's own files when they are still as synced. Other PCs would
   * wait for them ("not-arrived") until this PC saved again. Returns how many went back.
   */
  async heal(copyKey: Uint8Array, roots: CopyRoot[], state: CopyState, wanted: () => boolean = () => true): Promise<number> {
    if (!this.storage.missingParts || state.version === 0) return 0;
    const missing = new Set(await this.storage.missingParts([...new Set(Object.values(state.files).flatMap((file) => file.parts))]));
    if (missing.size === 0) return 0;
    const keys = copyKeys(copyKey);
    let put = 0;
    for (const file of await scanCopy(roots)) {
      const synced = state.files[file.path];
      // Changed since: the next upload sends it anyway.
      if (!synced || synced.size !== file.size || synced.mtimeMs !== file.mtimeMs || !synced.parts.some((id) => missing.has(id))) continue;
      const content = unlessHeld(await lookBytes(file.file));
      if (content === null) continue;
      // Turned off or deleted meanwhile: nothing more goes into the folder.
      if (!wanted()) return put;
      const parts: { id: Buffer; data: Buffer }[] = [];
      for (let index = 0; index < Math.max(1, Math.ceil(content.length / PART_BYTES)); index++) {
        const plain = content.subarray(index * PART_BYTES, (index + 1) * PART_BYTES);
        const id = partId(keys, plain);
        if (!missing.delete(id.toString("hex"))) continue;
        parts.push({ id, data: seal(keys, plain) });
      }
      if (!wanted()) return put;
      await this.storage.putParts(parts);
      put += parts.length;
    }
    return put;
  }

  /**
   * Downloads the copy into `staging` (emptied first), checking every part and file against the key and the
   * manifest, and returns its version and the files as they will be synced once swapped in. Nothing outside
   * `staging` is touched; null when there is no copy. `synced` is the version this PC last synced: a copy the
   * service saved on top of an older one is refused ("older"), and so is one without a sealed version once this PC has
   * seen a sealed one (`seen.sealed`): a list from before Tavora sealed it can only be an old one served again. Likewise
   * one without a mark once this PC has seen a marked one (`seen.marked`) or the folder holds one: an older Tavora's, or
   * a part put in its place. In a folder (where versions only grow) a copy older than `synced` is refused too: newer
   * manifests were deleted, or the folder was put back to an earlier day. And one that didn't grow out of `synced`, by the
   * line sealed in it (grewFrom): another PC's save won over this PC's, or this PC was away for longer than the line goes
   * back. Those are asked about unless the user chose this copy (`seen.chosen`). Once `wanted` says no (the copy was turned
   * off meanwhile) it stops writing and answers null.
   */
  async download(
    copyKey: Uint8Array,
    roots: CopyRoot[],
    staging: string,
    synced = 0,
    seen: Pick<CopyState, "sealed" | "marked" | "listed"> & { chosen?: boolean } = {},
    wanted: () => boolean = () => true,
  ): Promise<DownloadedCopy | null> {
    const keys = copyKeys(copyKey);
    const current = await this.storage.manifest(synced);
    if (!current || !wanted()) return null;
    const { version } = current;
    let opened: ReturnType<typeof openManifest>;
    try {
      opened = openManifest(keys, current.sealed);
      if (opened.manifest.version !== undefined && opened.manifest.version !== version) throw new CopyError("damaged", "the copy's list belongs to another version");
      // A folder's file name says what the manifest was saved on top of; a marked one says so inside, and the two agree.
      if (opened.marked && current.base !== undefined && opened.manifest.parent !== current.base) throw new CopyError("damaged", "the copy's list belongs to another version");
    } catch (error) {
      // Earlier ones open with this key, so the key is right and the newest is what's off: the user may put their data on
      // top of it. Otherwise the key typed in isn't this copy's.
      if (error instanceof CopyError && error.reason === "damaged" && (await this.holdsMarked(keys))) throw new NewestUnreadable(version);
      throw error;
    }
    const { manifest, marked, listed } = opened;
    if (manifest.base !== undefined && (!Number.isSafeInteger(manifest.base) || manifest.base < 0 || manifest.base >= version)) throw new CopyError("damaged", "the copy's list belongs to another version");
    // Saved on top of an older version than this PC has: an old copy served as a new one, or a copy made anew after a
    // delete. The two look the same, so the caller asks instead of taking it. Not "damaged", which can mean a new key.
    if (manifest.base !== undefined && manifest.base < synced) throw new CopyError("older", "the copy was saved on top of an older version than this PC has");
    const sealed = manifest.version !== undefined || manifest.base !== undefined;
    if (!sealed && seen.sealed === true && synced > 0) throw new CopyError("older", "the copy's list has no sealed version, though this PC has seen one that has");
    // In a folder the PC picks versions, and each is above the one it was saved on: one below what this PC synced is an
    // older copy, whatever its name says it follows.
    if (current.base !== undefined && seen.chosen !== true && version < synced) throw new CopyError("older", "the copy is older than the one this PC last synced");
    // Without a mark it may be a part put in the manifest's place (one a module saved, shaped like a list), so it isn't
    // taken on its own once this PC knows marked ones, or the folder holds one: the user chooses, as for an older list.
    // Asked, they may take it.
    if (!marked && seen.chosen !== true && (seen.marked === true || (await this.holdsMarked(keys)))) throw new CopyError("older", "the copy's list has no mark, though marked ones are known");
    // In a folder two PCs may save at once, and the copy may not have grown out of what this PC synced: then this PC's
    // last save isn't in it, and it isn't taken on its own. Told by the line sealed in the newest list, under its mark;
    // file names only for a list of an older Tavora, as before (`current.follows`).
    if (current.base !== undefined && synced > 0 && version !== synced && seen.chosen !== true && !(await this.grewFrom(keys, opened, synced, current.follows, seen)))
      throw new CopyError("older", "the copy didn't grow out of the version this PC last synced");
    // By their names on this PC from here on: a carried file by its own (cloud-copy-overlays.ts).
    const files = manifest.files.map((file) => ({ ...file, path: localCopyPath(file.path, roots) }));
    if (!files.every((file): file is typeof file & { path: string } => file.path !== null)) throw new CopyError("damaged", "the copy's list is off");

    // The parts, checked against their names, then the files, checked against their hashes. Parts wait on disk, next to
    // the staging folder: a copy in a folder has no size limit, so it may not fit in memory.
    const partsDir = `${staging}.parts`;
    await rm(partsDir, { recursive: true, force: true });
    await mkdir(partsDir, { recursive: true });
    try {
      let missing = [...new Set(files.flatMap((file) => file.parts))];
      while (missing.length > 0) {
        const asked = new Set(missing.slice(0, ASK_IDS));
        const got = new Set<string>();
        const answer = await this.storage.getParts([...asked]);
        if (!wanted()) return null;
        for (const { id, data } of answer) {
          if (!asked.has(id) || got.has(id)) continue;
          let content: Buffer;
          try {
            content = open(keys, data);
          } catch {
            throw new CopyError("damaged", "a part could not be opened");
          }
          if (partId(keys, content).toString("hex") !== id) throw new CopyError("damaged", "a part is not what its name says");
          await writeFile(path.join(partsDir, id), content);
          got.add(id);
        }
        // In a synced folder the manifest may arrive before its parts: they come later.
        if (got.size === 0) throw this.storage.arrivesLate ? new CopyError("not-arrived", "parts of the copy are not here yet") : new CopyError("damaged", "parts of the copy are missing");
        missing = missing.filter((id) => !got.has(id));
      }

      await rm(staging, { recursive: true, force: true });
      await mkdir(staging, { recursive: true });
      const result: Record<string, Omit<SyncedFile, "mtimeMs">> = {};
      for (const file of files) {
        if (!wanted()) return null;
        const target = path.join(staging, ...file.path.split("/"));
        await mkdir(path.dirname(target), { recursive: true });
        await joinParts(partsDir, file, target);
        result[file.path] = { size: file.size, sha256: file.sha256, parts: file.parts };
      }
      return { version, pictures: manifest.pictures !== false, files: result, ...(sealed ? { sealed: true } : {}), ...(marked ? { marked: true } : {}), ...(listed ? { listed: true } : {}), keyId: keyFingerprint(copyKey) };
    } finally {
      await rm(partsDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

/** Writes a file from its parts, one part in memory at a time, and checks it against the copy's list. */
async function joinParts(partsDir: string, file: { size: number; sha256: string; parts: string[] }, target: string): Promise<void> {
  const hash = createHash("sha256");
  let size = 0;
  const out = await openFile(target, "w");
  try {
    for (const id of file.parts) {
      const content = unlessHeld(await lookBytes(path.join(partsDir, id)));
      if (content === null) throw new CopyError("damaged", "a part of the copy is gone");
      size += content.length;
      if (size > file.size) break;
      hash.update(content);
      await out.writeFile(content);
    }
    // On the disk before its list says it is there: a power cut can't leave a file of the right size full of zeros.
    await out.sync();
  } finally {
    await out.close();
  }
  if (size !== file.size || hash.digest("hex") !== file.sha256) throw new CopyError("damaged", "a file does not match the copy's list");
}

/** A copy downloaded into the staging folder: its version, and its files as they will be synced once swapped in. */
export interface DownloadedCopy {
  version: number;
  pictures: boolean;
  files: Record<string, Omit<SyncedFile, "mtimeMs">>;
  /** Its manifest sealed its version. */
  sealed?: boolean;
  /** Its manifest carried its mark. */
  marked?: boolean;
  /** Its manifest carried its line. */
  listed?: boolean;
  /** The key it came down with (CopyState `keyId`). */
  keyId?: string;
}

/**
 * Moves a file or folder, also from one drive to another (the module files folder may be elsewhere). Across drives
 * `to` appears only once it is whole, and `from` is renamed away before it is deleted, so a move cut off at any point
 * leaves one whole side to go on from (swapOne).
 */
async function move(from: string, to: string): Promise<void> {
  await mkdir(path.dirname(to), { recursive: true });
  // A rename would silently replace a file that is there, and a backup is never written over.
  if (await exists(to)) throw new Error(`${to} is already there`);
  try {
    await renameHeld(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    const part = `${to}.part`;
    await rm(part, { recursive: true, force: true });
    await cp(from, part, { recursive: true });
    await renameHeld(part, to);
    const done = `${from}.moved`;
    await renameHeld(from, done);
    await rm(done, { recursive: true, force: true });
  }
}

/** `target`, or with a number after it when that name is taken. */
async function freePath(target: string): Promise<string> {
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? target : `${target}.${n}`;
    if (!(await exists(candidate))) return candidate;
  }
}

/** Where a swap's backup keeps what was written in a place after the swap began (the app ran on a swap that failed). */
export const WRITTEN_SINCE = "written-since";

/** After a name in `written-since`: what the copy or the app had put in a place when a swap was taken back. */
const UNDONE = ".undone";

/** A place's name in `written-since` without what freePath or a swap taken back added to it. */
const plainName = (name: string) => name.replace(/(\.undone)?(\.\d+)?$/, "");

/** The date of a synced file that was changed after it arrived: no real file has it, so it counts as changed. */
const CHANGED_SINCE = -1;

/** Where one root (or one entry of a root) is during a swap. */
interface SwapPlace {
  place: string;
  staged: string;
  kept: string;
  /** Where something written since the swap began goes. */
  since: string;
  inCopy: boolean;
}

/** Every root the copy replaces, or for a folder the user may share each of Tavora's entries in it. */
async function swapPlaces(staging: string, roots: CopyRoot[], keepIn: string, copy: DownloadedCopy): Promise<SwapPlace[]> {
  // What the copy holds, by root and by a root's top-level entry.
  const held = new Set<string>();
  for (const file of Object.keys(copy.files)) {
    const [root, entry] = file.split("/");
    held.add(root!);
    if (entry !== undefined) held.add(`${root}/${entry}`);
  }
  const places: SwapPlace[] = [];
  for (const root of roots.filter((candidate) => copy.pictures || !candidate.picture)) {
    // A list an older Tavora staged names a carried file where it carried it: it waits there in the staging folder, and
    // goes in from there, before module-data does.
    const listedCarried = root.carried !== undefined && !held.has(root.name) && copy.files[root.carried] !== undefined;
    // A copy without a carried file (an older Tavora's, or one saved before it carried them) says nothing about it: this
    // PC's stays, and goes up with its next save.
    if (root.carried !== undefined && !held.has(root.name) && !listedCarried) continue;
    const staged = listedCarried ? path.join(staging, ...root.carried!.split("/")) : path.join(staging, root.name);
    const kept = path.join(keepIn, root.name);
    const since = path.join(keepIn, WRITTEN_SINCE, root.name);
    if (!root.keep) {
      places.push({ place: root.path, staged, kept, since, inCopy: held.has(root.name) || listedCarried });
      continue;
    }
    // Only Tavora's own entries of a folder the user may share (the module files folder). One a later start moved into
    // `written-since` may be nowhere else.
    const here = (await namesIn(root.path)).filter(root.keep);
    const movedSince = (await namesIn(since)).map(plainName).filter(root.keep);
    const names = new Set([...here, ...(await namesIn(staged)), ...(await namesIn(kept)), ...movedSince]);
    for (const name of names) places.push({ place: path.join(root.path, name), staged: path.join(staged, name), kept: path.join(kept, name), since: path.join(since, name), inCopy: held.has(`${root.name}/${name}`) });
  }
  return places;
}

/**
 * Puts one root (or one entry of a root) of the copy in place. Safe to run again after being cut off at any point:
 * something the copy holds whose staged side is gone is in place already and stays. Once what was here is kept, whatever
 * is here now (a half-finished arrival, or what the app wrote after a swap failed) goes aside, never over the backup.
 */
async function swapOne({ place, staged, kept, since, inCopy }: SwapPlace, resumed: boolean): Promise<void> {
  await rm(`${place}.moved`, { recursive: true, force: true });
  const waiting = await exists(staged);
  if (!waiting && inCopy) return;
  // A swap going on from an earlier start: the app may have run on this place since, so it counts as written since
  // until sortWrittenSince has told what really changed.
  if (await exists(place)) await move(place, resumed || (await exists(kept)) ? await freePath(since) : kept);
  if (waiting) await move(staged, place);
}

/** Copies a swap put in before its list was lost (`lists`), and the places they are known to have put in (`places`, by name in the copy). */
export interface EarlierCopies {
  lists: readonly DownloadedCopy[];
  places: readonly string[];
}

/**
 * Sorts what a settled swap put in `written-since`, so only real work stays there. A file with the copy's content is no
 * one's work and goes; one as this PC last synced it (`before`) is an ordinary backup and joins the rest. One with the
 * content of an `earlier` copy goes too, but only in a place that copy is known to have put in: elsewhere it may be this
 * PC's own file from before the swap, which only looks the same. What can't be read stays, as it may be work. True when
 * anything is left: the user is told, and pruning keeps it.
 */
export async function sortWrittenSince(keepIn: string, copy: DownloadedCopy, before: CopyState, earlier: EarlierCopies = { lists: [], places: [] }): Promise<boolean> {
  const putInEarlier = (name: string) => earlier.places.some((place) => name === place || name.startsWith(`${place}/`));
  const root = path.join(keepIn, WRITTEN_SINCE);
  const walk = async (dir: string, name: string): Promise<void> => {
    const names = await lookNames(dir);
    if (names.status !== "present") return;
    for (const entry of names.value) {
      const file = path.join(dir, entry);
      // A place's own name may carry what freePath or a swap taken back added to it; below that, names are as they were.
      const plain = name.split("/").length < 2 ? plainName(entry) : entry;
      const inCopy = name ? `${name}/${plain}` : plain;
      const info = await lookStat(file);
      if (info.status !== "present") continue;
      if (info.value.isDirectory()) {
        await walk(file, inCopy);
        await rmdir(file).catch(() => undefined);
        continue;
      }
      const sha = await look(() => fileSha256(file));
      if (sha.status !== "present") continue;
      if (copy.files[inCopy]?.sha256 === sha.value) {
        await rm(file, { force: true }).catch(() => undefined);
      } else if (before.files[inCopy]?.sha256 === sha.value) {
        const kept = path.join(keepIn, ...inCopy.split("/"));
        const there = await lookStat(kept);
        if (there.status === "missing") await move(file, kept).catch(() => undefined);
        else if (there.status === "present") {
          const same = await look(() => fileSha256(kept));
          if (same.status === "present" && same.value === sha.value) await rm(file, { force: true }).catch(() => undefined);
        }
      } else if (putInEarlier(inCopy) && earlier.lists.some((other) => other.files[inCopy]?.sha256 === sha.value)) {
        await rm(file, { force: true }).catch(() => undefined);
      }
    }
  };
  await walk(root, "");
  await rmdir(root).catch(() => undefined);
  return (await lookStat(root)).status !== "missing";
}

/** The places a copy will fill that hold nothing now, noted before a swap so taking it back can empty them again. */
export async function emptyPlaces(staging: string, roots: CopyRoot[], keepIn: string, copy: DownloadedCopy): Promise<string[]> {
  const empty: string[] = [];
  for (const { place, inCopy } of await swapPlaces(staging, roots, keepIn, copy)) if (inCopy && !(await exists(place))) empty.push(place);
  return empty;
}

/**
 * The places of `copy` its swap has surely put in, by name in the copy: its staged side is gone, and what was here before
 * is in the backup or there was nothing (`empty`). A place moved again by a later start, or one whose staged side was lost
 * some other way, isn't sure, and isn't named.
 */
export async function placesPutIn(staging: string, roots: CopyRoot[], keepIn: string, copy: DownloadedCopy, empty: readonly string[]): Promise<string[]> {
  const names: string[] = [];
  for (const { place, staged, kept, inCopy } of await swapPlaces(staging, roots, keepIn, copy)) {
    if (!inCopy || (await exists(staged))) continue;
    if (!(await exists(kept)) && !empty.includes(place)) continue;
    names.push(path.relative(keepIn, kept).split(path.sep).join("/"));
  }
  return names;
}

/**
 * The same for another copy once a swap has begun (its list was lost, and a newer copy takes its place): what was empty
 * before (`before`), and a place the new copy holds with nothing in it, in the backup or in `written-since`.
 */
export async function emptyPlacesSince(staging: string, roots: CopyRoot[], keepIn: string, copy: DownloadedCopy, before: readonly string[]): Promise<string[]> {
  const empty = new Set(before);
  for (const { place, kept, since, inCopy } of await swapPlaces(staging, roots, keepIn, copy)) {
    if (!inCopy || (await exists(place)) || (await exists(kept))) continue;
    if ((await namesIn(path.dirname(since))).some((name) => plainName(name) === path.basename(since))) continue;
    empty.add(place);
  }
  return [...empty];
}

/**
 * The same, told afterwards when the swap's plan is lost: a place the copy holds that has nothing in the backup, in
 * `written-since` or still waiting in the staging folder held nothing before the swap.
 */
export async function filledPlaces(staging: string, roots: CopyRoot[], keepIn: string, copy: DownloadedCopy): Promise<string[]> {
  const empty: string[] = [];
  for (const { place, staged, kept, since, inCopy } of await swapPlaces(staging, roots, keepIn, copy)) {
    if (!inCopy || (await exists(staged)) || (await exists(kept))) continue;
    if ((await namesIn(path.dirname(since))).some((name) => plainName(name) === path.basename(since))) continue;
    empty.push(place);
  }
  return empty;
}

/**
 * Takes back a swap that didn't finish, when the user would rather have this PC's data. What was here goes back in its
 * place: from the backup, or from `written-since` when a later start moved it there. What the copy or the app put in the
 * place goes aside as `.undone`, which is never taken for the original, so running this again changes nothing. Going back
 * to the backup sets what `written-since` holds for the place aside first, so a second run can't take that for the
 * original either. A place that was `empty` before is emptied again. The caller clears the staging.
 */
export async function undoSwap(staging: string, roots: CopyRoot[], keepIn: string, copy: DownloadedCopy, empty: readonly string[]): Promise<void> {
  for (const { place, kept, since } of await swapPlaces(staging, roots, keepIn, copy)) {
    await rm(`${place}.moved`, { recursive: true, force: true });
    const isThere = await exists(place);
    const wasEmpty = empty.includes(place);
    const original = (await exists(kept)) ? kept : !wasEmpty && (await exists(since)) ? since : null;
    if (original) {
      if (original === kept && (await exists(since))) await move(since, await freePath(`${since}${UNDONE}`));
      if (isThere) await move(place, await freePath(`${since}${UNDONE}`));
      await move(original, place);
    } else if (isThere && wasEmpty) {
      await move(place, await freePath(`${since}${UNDONE}`));
    }
  }
}

/**
 * Puts a downloaded copy (in `staging`) in place of this PC's data, after moving what was there into
 * `keepIn`, so the side not kept stays as a local backup. A copy that left out pictures leaves this PC's
 * pictures where they are. Only runs while nothing reads the data (before the workspaces load). Cut off, it
 * is run again with the same `keepIn` and `resumed`, and goes on where it stopped (swapOne); a file the app changed
 * in place meanwhile then counts as changed, so it goes up instead of passing for what the copy holds.
 * Returns the state to keep: the copy's files with their dates on this PC.
 */
export async function swapInCopy(staging: string, roots: CopyRoot[], keepIn: string, copy: DownloadedCopy, resumed = false): Promise<CopyState> {
  const taking = roots.filter((root) => copy.pictures || !root.picture);
  await mkdir(keepIn, { recursive: true });
  for (const place of await swapPlaces(staging, roots, keepIn, copy)) await swapOne(place, resumed);
  await rm(staging, { recursive: true, force: true });
  const files: Record<string, SyncedFile> = {};
  for (const found of await scanCopy(taking)) {
    // A carried file by its own name, or (in a list an older Tavora staged) where it was carried.
    const synced = copy.files[found.path] ?? copy.files[copyPathIn(found.path, roots)];
    if (!synced) continue;
    const same = !resumed || (found.size === synced.size && (await fileSha256(found.file)) === synced.sha256);
    files[found.path] = { ...synced, mtimeMs: same ? found.mtimeMs : CHANGED_SINCE };
  }
  return {
    version: copy.version,
    pictures: copy.pictures,
    files,
    ...(copy.sealed ? { sealed: true } : {}),
    ...(copy.marked ? { marked: true } : {}),
    ...(copy.listed ? { listed: true } : {}),
    ...(copy.keyId !== undefined ? { keyId: copy.keyId } : {}),
  };
}

// What this PC keeps about the copy: the state in cloud-copy.json (paths, sizes, hashes and part ids,
// nothing of the content). The key is the account's (account-key.ts). Read and written with copy-files.ts.

/** The state a record holds; one a newer Tavora wrote counts as empty. Null for one that isn't a state. */
function parseState(saved: SavedRecord): CopyState | null {
  const { version } = SAVED_FILES.cloudCopy;
  if (typeof saved.v === "number" && saved.v > version) return EMPTY_STATE;
  if (saved.v !== version || typeof saved.version !== "number" || typeof saved.files !== "object" || saved.files === null) return null;
  return { version: saved.version, pictures: saved.pictures !== false, files: saved.files as Record<string, SyncedFile>, ...(saved.kept === true ? { kept: true } : {}), ...(saved.sealed === true ? { sealed: true } : {}), ...(saved.marked === true ? { marked: true } : {}), ...(saved.listed === true ? { listed: true } : {}), ...(typeof saved.keptFrom === "number" && Number.isSafeInteger(saved.keptFrom) ? { keptFrom: saved.keptFrom } : {}), ...(typeof saved.keyId === "string" ? { keyId: saved.keyId } : {}) };
}

/**
 * The state as saved, or held when it is busy or damaged (a damaged one is also copied aside and left where it is, as
 * its being there says the copy is on; the user isn't told, as nothing of theirs is in it). One a newer Tavora wrote is
 * copied aside and counts as empty.
 */
export function lookCopyState(file: string): Promise<Looked<CopyState>> {
  return lookCopyFile(file, "state", parseState);
}

/** The state as saved, or the empty one when it can't be used. */
export async function loadCopyState(file: string): Promise<CopyState> {
  const looked = await lookCopyState(file);
  return looked.status === "present" ? looked.value : EMPTY_STATE;
}

/**
 * Writes the state, at once and flushed. During a swap it goes to another file than cloud-copy.json (CopySync.parkState).
 * Refused (HeldError) while the file can't be read.
 */
export async function saveCopyState(file: string, state: CopyState): Promise<void> {
  await writeCopyFile(file, "state", { version: state.version, pictures: state.pictures, files: state.files, ...(state.kept ? { kept: true } : {}), ...(state.sealed ? { sealed: true } : {}), ...(state.marked ? { marked: true } : {}), ...(state.listed ? { listed: true } : {}), ...(state.keptFrom !== undefined ? { keptFrom: state.keptFrom } : {}), ...(state.keyId !== undefined ? { keyId: state.keyId } : {}) });
}

/** Removes the state (the copy is off, or it moved). Refused (HeldError) while the file can't be read. */
export function removeCopyState(file: string): Promise<void> {
  return removeCopyFile(file, "state");
}
