import { createHash } from "node:crypto";
import { closeSync, createReadStream, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync } from "node:fs";
import { open, stat, type FileHandle } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { allowsPersonalWorkspaces, catalogListingProblem, folderKey, organizeKey, isGameId, isReleaseVersion, LOCAL_OWNER, manifestFiles, MAX_README_BYTES, MAX_SCREENSHOT_BYTES, MAX_SCREENSHOT_PIXELS, validateChangelog, validateManifest, type LeaderboardBoard, type ModuleManifest } from "@tavora/module-schema";
import { MANIFEST_FILE, privateKeyFile, readZip, SIGNATURE_FILE, signedHash, verifyFiles, ZIP_LIMITS, zipDirectory, zipDirectoryAt, ZipError, zipFiles, type ZipFile } from "@tavora/pack";
import { writeFileAtomicSync } from "./fs-atomic.ts";
import { inspectPng, isWebp } from "./png.ts";
import { FREE_AFTER_BYTES, freeMemory, MAX_MANIFEST_BYTES, MAX_SIGNATURE_BYTES, metadataProblem, UPLOAD_MEMORY_BYTES, uploadMemory } from "./upload-memory.ts";
import { sha256Hex } from "./hash.ts";
import { compareModuleVersions } from "../../desktop/src/shared/module-version.ts";
import { openStateDb } from "./sqlite.ts";

/**
 * The module catalog (Milestone E, docs/catalog-threat-model.md): community modules, each with the
 * versions that were added, and their zips stored under their SHA-256. Publishers upload with
 * `tavora-pack publish` (catalog-publish.ts); the maintainer can add by hand with `scripts/catalog.ts`. Every zip is checked the way the app's
 * zip installer checks it (C1, C8) before anything is stored, and nothing in it is ever unpacked to
 * disk or run. The app still checks each zip again itself; the service is never what makes one trusted.
 */

export class CatalogError extends Error {}

/** Why backfillSignedHashes() skips a version whose zip prune() deleted: expected, not a fault. */
export const REMOVED_ZIP = "its zip was removed to make room";
/** catalog_state: the zip the backfill is reading now, and the ones a run died reading (see backfillSignedHashes). */
const BACKFILL_READING = "signed_backfill_reading";
const BACKFILL_STALLED = "signed_backfill_stalled";
/** A zip a start died reading this many times in a row is left alone for BACKFILL_RETRY_MS. */
const BACKFILL_DEATHS = 2;
/** How zip_removed starts for a zip the backfill found gone: unlike one pruned on purpose, it can come back. */
const MISSING_ZIP = "missing:";
const BACKFILL_RETRY_MS = 86_400_000;

type StalledZips = Record<string, { deaths: number; at: number }>;

/** The saved marks. An older service kept a plain list of hashes "for good": those read as never tried again yet, so they are. */
function stalledZips(saved: string | null): StalledZips {
  let value: unknown;
  try {
    value = JSON.parse(saved ?? "{}");
  } catch {
    // A broken note must not stop every start: the backfill then tries every zip again.
    console.warn("[tavora-api] The saved list of stalled zips can't be read; starting it over.");
    return {};
  }
  return Array.isArray(value) || typeof value !== "object" || value === null ? {} : (value as StalledZips);
}

/** How much of a zip a download holds at a time. */
const ZIP_CHUNK_BYTES = 64 * 1024;

/** The SHA-256 of a file, read through a small buffer. */
async function fileSha256(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file, { highWaterMark: ZIP_CHUNK_BYTES })) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** The first `size` bytes of a file as a stream that reads a chunk only when asked for one, and closes the file when it ends or is cancelled. */
function fileStream(file: string, size: number): ReadableStream<Uint8Array> {
  let handle: FileHandle | null = null;
  let position = 0;
  const close = async () => {
    const open = handle;
    handle = null;
    await open?.close();
  };
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          handle ??= await open(file, "r");
          const chunk = Buffer.allocUnsafeSlow(Math.min(ZIP_CHUNK_BYTES, size - position));
          const { bytesRead } = chunk.length === 0 ? { bytesRead: 0 } : await handle.read(chunk, 0, chunk.length, position);
          if (bytesRead === 0) {
            await close();
            if (position === size) controller.close();
            else controller.error(new Error("the zip ended early"));
            return;
          }
          position += bytesRead;
          controller.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, bytesRead));
          if (position === size) {
            await close();
            controller.close();
          }
        } catch (error) {
          await close().catch(() => {});
          controller.error(error);
        }
      },
      cancel: close,
    },
    { highWaterMark: 0 },
  );
}

/** What reading a zip file by file holds at most: the zip and its biggest file. Zero when its directory can't be read (reading it then fails at once). */
function largestHold(zip: Buffer): number {
  try {
    return zip.length + Math.max(0, ...zipDirectory(zip).map((file) => file.size));
  } catch {
    return 0;
  }
}

/** Tavora's own modules stay bundled with the app; the catalog holds community modules only. */
const OFFICIAL_PREFIX = "tavora.";

/** Whether a module id is one of Tavora's own (`tavora.*`); nothing is stored for it, the id says it. */
export const isOfficialId = (id: string) => id.startsWith(OFFICIAL_PREFIX);
const SHA256 = /^[0-9a-f]{64}$/;
/** Widest and tallest screenshot the catalog takes, in pixels (module-schema, so tavora-pack and the app check it first). */
export { MAX_SCREENSHOT_PIXELS };

export type ScreenshotType = "png" | "webp";

/** A screenshot's kind by its own bytes (C10, like icons in G10), or null unless it is a well-formed PNG or WebP within the limits. */
export function screenshotType(bytes: Uint8Array): ScreenshotType | null {
  if (inspectPng(bytes, MAX_SCREENSHOT_BYTES, MAX_SCREENSHOT_PIXELS)) return "png";
  return isWebp(bytes, MAX_SCREENSHOT_BYTES, MAX_SCREENSHOT_PIXELS) ? "webp" : null;
}

/** Largest icon a listing shows, as for icons in the app (G10). */
export const MAX_LISTING_ICON_BYTES = 256 * 1024;
/** Widest and tallest icon a listing shows, in pixels. */
export const MAX_LISTING_ICON_PIXELS = 1024;

/** An icon's kind by its own bytes, or null unless it is a well-formed PNG or WebP of at most 256 KB and 1024 px. */
export function iconType(bytes: Uint8Array): ScreenshotType | null {
  if (inspectPng(bytes, MAX_LISTING_ICON_BYTES, MAX_LISTING_ICON_PIXELS)) return "png";
  return isWebp(bytes, MAX_LISTING_ICON_BYTES, MAX_LISTING_ICON_PIXELS) ? "webp" : null;
}

/** A readme as text, or null unless it is UTF-8 of at most MAX_README_BYTES without control characters other than tabs and line breaks. */
export function readmeText(bytes: Buffer): string | null {
  if (bytes.length > MAX_README_BYTES) return null;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  return /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text) ? null : text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
}

/** A picture of a listing (a screenshot or the icon): the file is served by its hash, so the app can check it. */
export interface CatalogScreenshot {
  sha256: string;
  type: ScreenshotType;
  size: number;
}

/**
 * The lists signed offline with Tavora's catalogue key (`pnpm tavora-catalog-sign`): revoked keys with
 * their allowlists (C6), blocked zips (C14), key successions (C7) and the file rules (which types modules may save and
 * have Tavora organize, C17). The service only stores and serves them unchanged; the app checks the signature, the
 * sequence number and the age itself (C2).
 */
export const SIGNED_LISTS = ["revocations", "blocks", "successions", "rules"] as const;
export type SignedList = (typeof SIGNED_LISTS)[number];
export const MAX_LIST_BYTES = 1024 * 1024;
export const isSignedList = (value: string): value is SignedList => (SIGNED_LISTS as readonly string[]).includes(value);

export interface CheckedZip {
  manifest: ModuleManifest;
  /** The publisher key's fingerprint: whose data the module gets on a user's PC. */
  owner: string;
  sha256: string;
  size: number;
  /** This version's patch notes from the module's changelog, if it has an entry for it. */
  notes: string[];
  /** The screenshots the manifest names, in its order, each checked to be a real picture. */
  screenshots: (CatalogScreenshot & { data: Buffer })[];
  /** The manifest icon when it is a real small picture; a listing simply has none otherwise. */
  icon: (CatalogScreenshot & { data: Buffer }) | null;
  /** The readme's text, checked to be plain UTF-8 within the limit. */
  readme: string | null;
  /** Every file of the zip, for the automatic checks (moderation.ts). Never stored. */
  files: ZipFile[];
}

/**
 * Refuses a pre-release version (1.0.0-beta.1): new versions are plain major.minor.patch for every publisher
 * (decided 2026-10-30). Also refuses what the app would leave out of its catalog list, so a new version can't make a
 * module vanish. Versions listed before stay listed and install, and the checks of live versions don't use this.
 */
export function checkReleaseVersion(manifest: ModuleManifest): void {
  if (!isReleaseVersion(manifest.version)) throw new CatalogError(`Its version ${manifest.version} is a pre-release. Publish a plain major.minor.patch version such as ${manifest.version.split("-")[0]}.`);
  const problem = catalogListingProblem(manifest);
  if (problem) throw new CatalogError(problem);
}

/** Why a version waits: which check stopped it, a short text for its developer, and what helps the maintainer judge it. */
export interface ReviewReason {
  check: string;
  text: string;
  detail?: string;
  /** A kind of this check's reason that has its own line in the email (the virus scan's "couldn't scan all of it"). */
  kind?: string;
}

/** What is kept with a version that waits for review. */
export interface ReviewInfo {
  reasons: ReviewReason[];
  /** The language of the developer's request ("en" or "de"), for the emails that follow. */
  language: string;
  /** The publish token's name when it came from CI. */
  token: string | null;
  /** One of Tavora's own modules: its reasons are kept for the admin page, but it lists at once. */
  official?: boolean;
}

/** listed: handed out; waiting: a person looks at it first; pulled: its developer took it off the catalog for good. */
export type VersionStatus = "listed" | "waiting" | "pulled";

/** Why pull() refused: no such version, still waiting, pulled already, the module taken down, or nothing left to serve. */
export type PullRefusal = "not-found" | "waiting" | "pulled" | "taken-down" | "last-version";

/** How long a pulled version's zip is kept, private, for reports and the maintainer, before dropPulledZips() deletes it. */
export const PULLED_ZIP_DAYS = 30;

/** What pull() did: the version it pulled and the one the catalog serves now, or why it refused. */
export type PullResult = { refused: PullRefusal } | { id: string; name: string; version: string; current: string };

/** A version waiting for review, with what the maintainer needs to judge it. */
export interface WaitingVersion {
  sha256: string;
  id: string;
  version: string;
  size: number;
  owner: string;
  accountId: string | null;
  queuedAt: string;
  manifest: ModuleManifest;
  notes: string[];
  readme: string | null;
  screenshots: CatalogScreenshot[];
  icon: CatalogScreenshot | null;
  review: ReviewInfo;
}

/** The files of a zip that count for telling copies apart: [sha256, size] each. Tiny files and the manifest and signature are left out. */
export const MIN_COPY_FILE_BYTES = 64;
export function copyHashes(files: readonly ZipFile[]): [string, number][] {
  return files
    .filter((file) => file.name !== MANIFEST_FILE && file.name !== SIGNATURE_FILE && file.data.length >= MIN_COPY_FILE_BYTES)
    .map((file): [string, number] => [sha256Hex(file.data), file.data.length]);
}

/** Checks a module zip the way the app's installer does, and refuses what the catalog does not take. */
export function checkCatalogZip(bytes: Buffer, options: { official?: boolean } = {}): CheckedZip {
  if (bytes.length > ZIP_LIMITS.maxArchiveBytes) throw new CatalogError("The zip is too big.");
  let files;
  try {
    // Before anything is unpacked: these files are read as text and as JSON, which takes several times their size.
    const tooBig = metadataProblem(zipDirectory(bytes));
    if (tooBig) throw new CatalogError(tooBig);
    files = readZip(bytes);
  } catch (error) {
    if (error instanceof ZipError) throw new CatalogError(`The zip was refused: ${error.message}.`);
    throw error;
  }
  const file = (name: string) => files.find((entry) => entry.name === name);
  const json = (name: string): unknown => {
    try {
      return JSON.parse(file(name)!.data.toString("utf8"));
    } catch {
      throw new CatalogError(`Its ${name} is not valid JSON.`);
    }
  };
  if (!file(MANIFEST_FILE)) throw new CatalogError(`It has no ${MANIFEST_FILE}.`);
  // A private key never goes out with a module (decided 2026-11-13); older packers took one that sat next to the entry page.
  const key = privateKeyFile(files);
  if (key !== null) throw new CatalogError(`It holds ${key}, which looks like a private key. Move it out of the module folder and pack again.`);
  const result = validateManifest(json(MANIFEST_FILE));
  if (!result.ok) throw new CatalogError(`Its manifest is invalid: ${result.errors.slice(0, 2).join("; ")}.`);
  const { manifest } = result;
  const { entries, icons, screenshots: shots } = manifestFiles(manifest);
  for (const name of [...entries, ...icons, ...shots]) if (!file(name)) throw new CatalogError(`It names ${name}, which is missing.`);
  // Tavora's own ids pass only for the publish route, which then holds them to the pinned key and account.
  if (isOfficialId(manifest.id) && !options.official) throw new CatalogError("Its id is reserved for Tavora's own modules, which stay bundled with the app.");

  const verified = verifyFiles(files);
  if (!verified.ok) throw new CatalogError(`It was refused: ${verified.reason}.`);
  if (verified.owner === LOCAL_OWNER) throw new CatalogError("It is not signed. Pack it with tavora-pack, which signs it with your publisher key.");

  let notes: string[] = [];
  if (manifest.changelog !== undefined) {
    const changelogFile = file(manifest.changelog);
    if (!changelogFile) throw new CatalogError(`It names ${manifest.changelog}, which is missing.`);
    if (changelogFile.data.length > MAX_MANIFEST_BYTES) throw new CatalogError(`Its ${manifest.changelog} is too big.`);
    const changelog = validateChangelog(json(manifest.changelog));
    if (!changelog.ok) throw new CatalogError(`Its changelog is invalid: ${changelog.errors.slice(0, 2).join("; ")}.`);
    notes = changelog.entries.find((entry) => entry.version === manifest.version)?.notes ?? [];
  }
  const screenshots = shots.map((name) => {
    const data = file(name)!.data;
    const type = screenshotType(data);
    if (!type || !name.endsWith(`.${type}`)) {
      throw new CatalogError(`Its screenshot ${name} is not a ${name.endsWith(".webp") ? "WebP" : "PNG"} of at most ${MAX_SCREENSHOT_BYTES / 1024 / 1024} MB and ${MAX_SCREENSHOT_PIXELS} px.`);
    }
    return { sha256: sha256Hex(data), type, size: data.length, data };
  });
  let readme: string | null = null;
  if (manifest.readme !== undefined) {
    const data = file(manifest.readme)?.data;
    if (!data) throw new CatalogError(`It names ${manifest.readme}, which is missing.`);
    readme = readmeText(data);
    if (readme === null) throw new CatalogError(`Its readme ${manifest.readme} must be UTF-8 text of at most ${MAX_README_BYTES / 1024} KB.`);
  }
  const iconData = manifest.icon === undefined ? undefined : file(manifest.icon)?.data;
  const kind = iconData ? iconType(iconData) : null;
  const icon = iconData && kind && manifest.icon!.endsWith(`.${kind}`) ? { sha256: sha256Hex(iconData), type: kind, size: iconData.length, data: iconData } : null;
  return { manifest, owner: verified.owner, sha256: sha256Hex(bytes), size: bytes.length, notes, screenshots, icon, readme, files };
}

/** What a user sees of a module in the catalog, at its newest version. */
export interface CatalogEntry {
  id: string;
  name: string;
  description: string | null;
  version: string;
  minTavora: string | null;
  /** Empty: for any game. */
  games: string[];
  /** Whether it may be added to a personal workspace (only modules for any game can be). */
  personalWorkspaces: boolean;
  /**
   * `folders`: permissions.folders as grant keys (folderKey); Tavora 0.23.112 and older ignore it. `organize`:
   * permissions.organize as grant keys (organizeKey), left out when there are none; Tavora 1.0.9 and older ignore it.
   */
  permissions: { network: string[]; connectors: string[]; folders: string[]; organize?: string[] };
  /** The fingerprint of the publisher key that signed this version: the module's first key, or its successor. */
  owner: string;
  zip: { sha256: string; size: number };
  publishedAt: string;
  notes: string[];
  /** The module's web page from its manifest, http or https; the app shows it as plain text and opens it like a module link. */
  homepage: string | null;
  /** Where users send feedback, from its manifest: an https address or an email address; the app opens it only after a click. */
  support: string | null;
  /** The name and description in other languages, from the manifest's `translations`, keyed by language code. */
  translations: Record<string, { name?: string; description?: string }>;
  screenshots: CatalogScreenshot[];
  icon: CatalogScreenshot | null;
}

/**
 * A version on a module's page. A listed one carries its zip's hash and size, and `available` says whether the catalog still
 * hands that zip out (older ones lose it to make room). A pulled one has no zip: `pulled`, with its developer's reason and when.
 * Tavora 1.0.20 and older read only version, publishedAt and notes.
 */
export interface CatalogVersion {
  version: string;
  publishedAt: string;
  notes: string[];
  sha256?: string;
  size?: number;
  available: boolean;
  pulled: boolean;
  reason?: string | null;
  pulledAt?: string;
}

export type CatalogFilter = { game: string } | { personal: true } | Record<string, never>;

export interface CatalogReport {
  sha256: string;
  id: string;
  name: string;
  version: string;
  owner: string;
  count: number;
  firstAt: string;
  lastAt: string;
  listed: boolean;
}

export interface CatalogModuleRow {
  id: string;
  owner: string;
  listed: boolean;
  /** Listed versions: the ones Browse can offer. */
  versions: number;
  /** The newest listed version; null while every version still waits for review. */
  latest: string | null;
  /** Versions waiting for review, apart from the listed ones. */
  waiting: number;
}

/** A module as the admin panel lists it; versions newest first. */
export interface AdminModule {
  id: string;
  name: string;
  owner: string;
  listed: boolean;
  createdAt: string;
  installs: number;
  storedBytes: number;
  /** The newest version's listing icon, if it has one: shown in the admin lists. */
  icon: CatalogScreenshot | null;
  /** The boards the newest version's manifest declares for leaderboards; null when it declares none. */
  leaderboards: { boards: LeaderboardBoard[] } | null;
  /**
   * status: listed once approved; waiting while a person still has to review it; pulled once its developer took it off (pulledAt,
   * pullReason; both null otherwise). notes: that version's patch notes from the module's changelog (empty when it has none).
   */
  versions: { version: string; sha256: string; publishedAt: string; size: number; zipKept: boolean; status: VersionStatus; notes: string[]; pulledAt: string | null; pullReason: string | null }[];
}

interface WaitingSql {
  sha256: string;
  module_id: string;
  version: string;
  size: number;
  manifest: string;
  notes: string;
  published_at: string;
  account_id: string | null;
  signer: string | null;
  screenshots: string | null;
  icon: string | null;
  readme: string | null;
  review: string | null;
  owner: string;
}

interface VersionSql {
  module_id: string;
  owner: string;
  version: string;
  sha256: string;
  size: number;
  manifest: string;
  notes: string;
  published_at: string;
  screenshots: string | null;
  icon: string | null;
}

const LATEST = `
  select m.id as module_id, coalesce(v.signer, m.owner) as owner, v.version, v.sha256, v.size, v.manifest, v.notes, v.published_at, v.screenshots, v.icon
  from modules m join versions v on v.seq = (select max(seq) from versions where module_id = m.id and status = 'listed')
  where m.listed = 1`;

/** The manifest's translated name and description, by language; languages that translate neither are left out. */
function listedTranslations(manifest: ModuleManifest): CatalogEntry["translations"] {
  const listed: CatalogEntry["translations"] = {};
  for (const [code, { name, description }] of Object.entries(manifest.translations ?? {})) {
    if (name !== undefined || description !== undefined) listed[code] = { ...(name !== undefined ? { name } : {}), ...(description !== undefined ? { description } : {}) };
  }
  return listed;
}

function entryOf(row: VersionSql): CatalogEntry {
  const manifest = JSON.parse(row.manifest) as ModuleManifest;
  return {
    id: manifest.id,
    name: manifest.name,
    description: manifest.description ?? null,
    version: row.version,
    minTavora: manifest.minTavora ?? null,
    games: manifest.games,
    personalWorkspaces: allowsPersonalWorkspaces(manifest),
    permissions: { network: manifest.permissions.network, connectors: manifest.permissions.connectors ?? [], folders: (manifest.permissions.folders ?? []).map(folderKey), ...(manifest.permissions.organize ? { organize: manifest.permissions.organize.map(organizeKey) } : {}) },
    owner: row.owner,
    zip: { sha256: row.sha256, size: row.size },
    publishedAt: row.published_at,
    notes: JSON.parse(row.notes) as string[],
    homepage: manifest.homepage ?? null,
    support: manifest.support ?? null,
    translations: listedTranslations(manifest),
    screenshots: row.screenshots === null ? [] : (JSON.parse(row.screenshots) as CatalogScreenshot[]),
    icon: row.icon === null ? null : (JSON.parse(row.icon) as CatalogScreenshot),
  };
}

/**
 * The catalog's own files, in a folder of the state directory: `catalog.sqlite` with the modules and
 * their versions, and `zips/<sha256>.zip`. A module's owner is set by its first version; later versions
 * must come from the same key, or its successor by a signed succession (C7), and be newer, so a version
 * can never be replaced or go back.
 */
export class CatalogStore {
  private readonly db: DatabaseSync;
  private readonly zips: string;
  private readonly shots: string;
  private readonly lists: string;
  /** Zips whose file was checked against their hash, with the size and change time it had then. */
  private readonly checkedZips = new Map<string, string>();
  private readonly checkingZips = new Map<string, Promise<boolean>>();

  constructor(dir: string) {
    mkdirSync(dir, { recursive: true });
    this.zips = path.join(dir, "zips");
    mkdirSync(this.zips, { recursive: true });
    this.shots = path.join(dir, "pictures");
    mkdirSync(this.shots, { recursive: true });
    this.lists = path.join(dir, "lists");
    mkdirSync(this.lists, { recursive: true });
    this.db = openStateDb(path.join(dir, "catalog.sqlite"));
    this.db.exec(`
      pragma journal_mode = wal;
      create table if not exists modules (
        id text primary key, owner text not null, listed integer not null default 1, created_at text not null
      );
      create table if not exists versions (
        seq integer primary key autoincrement,
        module_id text not null references modules (id), version text not null,
        sha256 text not null unique, size integer not null, manifest text not null, notes text not null,
        published_at text not null, account_id text,
        unique (module_id, version)
      );
    `);
    // Reports (C12): the module, key and zip a user pressed Report on, counted, never who pressed it.
    this.db.exec(`
      create table if not exists reports (
        sha256 text primary key, module_id text not null, owner text not null,
        count integer not null, first_at text not null, last_at text not null
      );
      create table if not exists report_notices (owner text primary key, notified_at text not null);
      -- Who reported (decided 2026-10-27): kept only while the report is open, one row per report.
      create table if not exists report_senders (
        id integer primary key autoincrement, sha256 text not null, module_id text not null, account_id text not null,
        reason text, note text, at integer not null
      );
      create index if not exists report_senders_sha on report_senders (sha256);
      create index if not exists report_senders_account on report_senders (account_id);
    `);
    // Installs from Browse, counted per module, never who installed it or from where.
    this.db.exec("create table if not exists installs (module_id text primary key, count integer not null)");
    // Since when the whole catalog has had no room (C9), and when the maintainer was last told.
    this.db.exec("create table if not exists catalog_state (name text primary key, value text not null)");
    // Catalogs from before signed uploads have no account_id: those versions were added by hand.
    const columns = (this.db.prepare("pragma table_info(versions)").all() as unknown as { name: string }[]).map((column) => column.name);
    if (!columns.includes("account_id")) this.db.exec("alter table versions add column account_id text");
    // The key that signed a version when it is not the module's owner (a successor key); null means the owner.
    if (!columns.includes("signer")) this.db.exec("alter table versions add column signer text");
    // A version's screenshots as JSON ([{ sha256, type, size }]); null for versions from before them.
    if (!columns.includes("screenshots")) this.db.exec("alter table versions add column screenshots text");
    // The listing icon ({ sha256, type, size }) and the readme's text; null without one.
    if (!columns.includes("icon")) this.db.exec("alter table versions add column icon text");
    if (!columns.includes("readme")) this.db.exec("alter table versions add column readme text");
    // When an older version's zip was deleted to make room (prune); the row stays for its notes and the signed lists.
    if (!columns.includes("zip_removed")) this.db.exec("alter table versions add column zip_removed text");
    // Review before listing (decided 2026-10-26): 'waiting' versions are not listed, and their zip stays private until a person
    // approves them. `review` holds why (JSON, see ReviewInfo), `file_hashes` the files' [sha256, size] for telling copies apart.
    if (!columns.includes("status")) this.db.exec("alter table versions add column status text not null default 'listed'");
    if (!columns.includes("review")) this.db.exec("alter table versions add column review text");
    if (!columns.includes("file_hashes")) this.db.exec("alter table versions add column file_hashes text");
    // The SHA-256 of what the zip's signature covers (signedHash in @tavora/pack), which a repack of the same signed files
    // can't change, so a block can name it as well as the zip's own hash (S7). Filled at upload; versions from before it
    // get it from backfillSignedHashes(), and stay null when their zip is gone.
    if (!columns.includes("signed_sha256")) this.db.exec("alter table versions add column signed_sha256 text");
    // When a version was listed: at upload, or when a person approved it. The revocation of a leaked key allows what was
    // listed before the report, so a version that waited until after it is not allowed. Listed rows without one (from before
    // it, or listed by an older service) count from their upload, as they always did; filled at every start.
    if (!columns.includes("listed_at")) this.db.exec("alter table versions add column listed_at text");
    this.db.exec("update versions set listed_at = published_at where status = 'listed' and listed_at is null");
    this.db.exec("create index if not exists versions_signed_sha256 on versions (signed_sha256)");
    // A version its developer pulled (status 'pulled', decided 2026-12-03): when, and the short reason they gave (null without one).
    if (!columns.includes("pulled_at")) this.db.exec("alter table versions add column pulled_at text");
    if (!columns.includes("pull_reason")) this.db.exec("alter table versions add column pull_reason text");
    // Every upload an account made, for the daily limit: a withdrawn version loses its row in `versions` but still counts.
    this.db.exec(`
      create table if not exists upload_log (id integer primary key autoincrement, account_id text not null, sha256 text not null, at text not null);
      create index if not exists upload_log_account on upload_log (account_id, at);
    `);
    this.db.exec(`
      create table if not exists trusted_accounts (account_id text primary key, since text not null);
      create table if not exists declined (
        sha256 text primary key, module_id text not null, version text not null, account_id text, reason text not null, note text, at text not null
      );
    `);
  }

  close(): void {
    this.db.close();
  }

  /**
   * Adds a checked zip as a module's newest version, and stores the zip under its hash. `uploadedBy`
   * is the account a publisher's upload came from; versions added by hand have none. `firstKey` says
   * which key a signing key succeeds (catalog-trust.ts); without it only the owner key adds versions. With `review` that has reasons the version
   * waits (not listed, zip kept privately) until approve(); without reasons it lists at once.
   */
  add(
    bytes: Buffer,
    now: Date = new Date(),
    uploadedBy: string | null = null,
    checked: CheckedZip = checkCatalogZip(bytes),
    firstKey: (fingerprint: string) => string = (fingerprint) => fingerprint,
    review?: ReviewInfo,
  ): CheckedZip {
    const { manifest, owner, sha256 } = checked;
    checkReleaseVersion(manifest);
    const conflict = this.versionConflict(checked, firstKey);
    if (conflict) throw new CatalogError(conflict);
    const module = this.db.prepare("select owner from modules where id = ?").get(manifest.id) as { owner: string } | undefined;

    // The files first, under their hashes, so a row never points at a file that is not there.
    writeFileAtomicSync(path.join(this.zips, `${sha256}.zip`), bytes);
    for (const shot of [...checked.screenshots, ...(checked.icon ? [checked.icon] : [])]) writeFileAtomicSync(path.join(this.shots, `${shot.sha256}.${shot.type}`), shot.data);
    const screenshots = checked.screenshots.map(({ sha256: hash, type, size }) => ({ sha256: hash, type, size }));
    const icon = checked.icon ? { sha256: checked.icon.sha256, type: checked.icon.type, size: checked.icon.size } : null;
    const at = now.toISOString();
    // Tavora's own modules belong to the pinned key even when a later key of it signs the first upload, so every later key
    // of the chain can update them.
    const stored = module?.owner ?? (isOfficialId(manifest.id) ? firstKey(owner) : owner);
    const waits = review !== undefined && review.reasons.length > 0 && !(review.official === true && isOfficialId(manifest.id));
    this.db.exec("begin");
    try {
      if (!module) this.db.prepare("insert into modules (id, owner, created_at) values (?, ?, ?)").run(manifest.id, stored, at);
      this.db
        .prepare("insert into versions (module_id, version, sha256, size, manifest, notes, published_at, account_id, signer, screenshots, icon, readme, status, review, file_hashes, signed_sha256, listed_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(
          manifest.id,
          manifest.version,
          sha256,
          checked.size,
          JSON.stringify(manifest),
          JSON.stringify(checked.notes),
          at,
          uploadedBy,
          stored !== owner ? owner : null,
          screenshots.length ? JSON.stringify(screenshots) : null,
          icon ? JSON.stringify(icon) : null,
          checked.readme,
          waits ? "waiting" : "listed",
          review ? JSON.stringify(review) : null,
          JSON.stringify(copyHashes(checked.files)),
          signedHash(checked.files),
          waits ? null : at,
        );
      if (uploadedBy !== null) {
        this.db.prepare("insert into upload_log (account_id, sha256, at) values (?, ?, ?)").run(uploadedBy, sha256, at);
        this.db.prepare("delete from upload_log where at < ?").run(new Date(now.getTime() - 2 * 86_400_000).toISOString());
      }
      this.db.exec("commit");
    } catch (error) {
      this.db.exec("rollback");
      throw error;
    }
    return checked;
  }

  /** Why this zip can't be added as the module's next version (another key's module, not newer, or already here), or null. */
  versionConflict({ manifest, owner, sha256 }: Pick<CheckedZip, "manifest" | "owner" | "sha256">, firstKey: (fingerprint: string) => string = (fingerprint) => fingerprint): string | null {
    const module = this.db.prepare("select owner from modules where id = ?").get(manifest.id) as { owner: string } | undefined;
    if (module && module.owner !== owner && firstKey(owner) !== module.owner) return `${manifest.id} belongs to another publisher key.`;
    const latest = this.db.prepare("select version from versions where module_id = ? order by seq desc limit 1").get(manifest.id) as { version: string } | undefined;
    if (latest && compareModuleVersions(manifest.version, latest.version) <= 0) return `${manifest.id} already has ${latest.version}; a new version must be newer.`;
    if (this.db.prepare("select 1 from versions where sha256 = ?").get(sha256)) return "This exact zip is already in the catalog.";
    return null;
  }

  /** Counts an upload that was refused after its scan: it used the service as much as one that was added. */
  countUpload(accountId: string, sha256: string, now: Date): void {
    this.db.prepare("insert into upload_log (account_id, sha256, at) values (?, ?, ?)").run(accountId, sha256, now.toISOString());
  }

  /** How many versions an account uploaded since a moment, withdrawn ones too. Versions from before the log count by their own row. */
  uploadsSince(accountId: string, since: Date): number {
    const from = since.toISOString();
    return (
      this.db
        .prepare(
          `select (select count(*) from upload_log where account_id = ? and at >= ?)
             + (select count(*) from versions v where v.account_id = ? and v.published_at >= ?
                and not exists (select 1 from upload_log l where l.sha256 = v.sha256 and l.at = v.published_at)) as n`,
        )
        .get(accountId, from, accountId, from) as { n: number }
    ).n;
  }

  /** The account is deleted: its upload log goes with it. */
  forgetUploads(accountId: string): void {
    this.db.prepare("delete from upload_log where account_id = ?").run(accountId);
  }

  /**
   * What the catalog did with a zip this account already uploaded, when it is still the module's newest version: the answer to
   * send again when a client lost the first one. Null otherwise, so anything else is refused as a repeat.
   */
  uploadedBefore(sha256: string, accountId: string): { status: VersionStatus; reasons: ReviewReason[] } | null {
    const row = this.db
      .prepare("select v.status, v.review, m.listed from versions v join modules m on m.id = v.module_id where v.sha256 = ? and v.account_id = ? and v.seq = (select max(seq) from versions where module_id = v.module_id)")
      .get(sha256, accountId) as { status: VersionStatus; review: string | null; listed: number } | undefined;
    // A pulled version is never answered as published again: sending it once more is a repeat.
    if (!row || row.status === "pulled" || (row.status === "listed" && row.listed !== 1)) return null;
    return { status: row.status, reasons: row.status === "waiting" && row.review ? (JSON.parse(row.review) as ReviewInfo).reasons : [] };
  }

  /** Whether a module is in the catalog but was taken off its list. */
  isTakenDown(id: string): boolean {
    return this.db.prepare("select 1 from modules where id = ? and listed = 0").get(id) !== undefined;
  }

  /** The bytes of every zip an account uploaded, or of the whole catalog, that is still stored. */
  storedBytes(accountId?: string): number {
    const row = (accountId === undefined
      ? this.db.prepare("select coalesce(sum(size), 0) as n from versions where zip_removed is null").get()
      : // A pulled zip kept for reports doesn't count against its account's room.
        this.db.prepare("select coalesce(sum(size), 0) as n from versions where account_id = ? and zip_removed is null and status <> 'pulled'").get(accountId)) as { n: number };
    return row.n;
  }

  /** A module's versions that still have their zip, past its newest `keep`, newest first. */
  private storedBeyond(moduleId: string, keep: number): { sha256: string; size: number; account_id: string | null }[] {
    return this.db
      .prepare("select sha256, size, account_id from versions where module_id = ? and zip_removed is null and status = 'listed' order by seq desc limit -1 offset ?")
      .all(moduleId, Math.max(0, keep)) as unknown as { sha256: string; size: number; account_id: string | null }[];
  }

  /**
   * The bytes a module's next version frees when only its newest `keep` versions keep their zips: the zips past
   * its newest `keep - 1` now. Only the account's own uploads count when `accountId` is given.
   */
  freedByNextVersion(moduleId: string, keep: number, accountId?: string): number {
    return this.storedBeyond(moduleId, keep - 1)
      .filter((version) => accountId === undefined || version.account_id === accountId)
      .reduce((sum, version) => sum + version.size, 0);
  }

  /**
   * Deletes the zips of a module's versions past its newest `keep`, so the catalog doesn't only grow. Their rows
   * stay (notes, signed lists, reports); the zips are gone for good and no longer handed out. Returns how many.
   */
  prune(moduleId: string, keep: number, now: Date = new Date()): number {
    this.dropPulledZips(now, moduleId);
    const old = this.storedBeyond(moduleId, keep);
    const mark = this.db.prepare("update versions set zip_removed = ? where sha256 = ?");
    for (const version of old) {
      // The row first: a zip that is not counted any more is never handed out, even if deleting the file fails.
      mark.run(now.toISOString(), version.sha256);
      rmSync(path.join(this.zips, `${version.sha256}.zip`), { force: true });
    }
    // Pictures only the removed versions named go too, also those of versions removed before this was done.
    const removed = this.db.prepare("select screenshots, icon from versions where module_id = ? and zip_removed is not null").all(moduleId) as unknown as { screenshots: string | null; icon: string | null }[];
    for (const row of removed) {
      const pictures = [...(row.screenshots ? (JSON.parse(row.screenshots) as CatalogScreenshot[]) : []), ...(row.icon ? [JSON.parse(row.icon) as CatalogScreenshot] : [])];
      for (const picture of pictures) this.dropPictureIfUnused(picture);
    }
    return old.length;
  }

  /**
   * Deletes a picture's file unless a version that keeps its zip, one whose zip is only marked missing (it comes back when
   * the file does), or a module's newest listed version, still names it.
   */
  private dropPictureIfUnused(picture: CatalogScreenshot): void {
    const pattern = `%"${picture.sha256}"%`;
    const used = this.db
      .prepare("select 1 from versions v where (v.zip_removed is null or v.zip_removed like 'missing:%' or v.seq = (select max(seq) from versions where module_id = v.module_id and status = 'listed')) and (v.screenshots like ? or v.icon like ?) limit 1")
      .get(pattern, pattern);
    if (!used) rmSync(path.join(this.shots, `${picture.sha256}.${picture.type}`), { force: true });
  }

  /**
   * The zips (SHA-256) a key signed that the catalog listed before a moment, oldest first. A version approved later is not one.
   * A pulled version counts like a listed one: it was handed out, so players who installed it before a revocation keep it allowed.
   */
  signedBy(fingerprint: string, before: Date): string[] {
    return (
      this.db
        .prepare("select v.sha256 from versions v join modules m on m.id = v.module_id where coalesce(v.signer, m.owner) = ? and coalesce(v.listed_at, v.published_at) < ? and v.status in ('listed', 'pulled') order by v.seq")
        .all(fingerprint, before.toISOString()) as unknown as { sha256: string }[]
    ).map((row) => row.sha256);
  }

  /** The versions a key signed that the catalog listed from `from` up to `to` (no end when null), oldest first; pulled ones too, as in signedBy. */
  signedBetween(fingerprint: string, from: Date, to: Date | null): { sha256: string; id: string; version: string; listedAt: string }[] {
    return (
      this.db
        .prepare(
          `select v.sha256, v.module_id as id, v.version, coalesce(v.listed_at, v.published_at) as listed_at from versions v join modules m on m.id = v.module_id
           where coalesce(v.signer, m.owner) = ? and v.status in ('listed', 'pulled') and coalesce(v.listed_at, v.published_at) >= ? and (? is null or coalesce(v.listed_at, v.published_at) < ?) order by v.seq`,
        )
        .all(fingerprint, from.toISOString(), to?.toISOString() ?? null, to?.toISOString() ?? null) as unknown as { sha256: string; id: string; version: string; listed_at: string }[]
    ).map((row) => ({ sha256: row.sha256, id: row.id, version: row.version, listedAt: row.listed_at }));
  }

  /** Takes a module out of the catalog or puts it back. Its versions and zips are kept. */
  setListed(id: string, listed: boolean): boolean {
    const changed = Number(this.db.prepare("update modules set listed = ? where id = ?").run(listed ? 1 : 0, id).changes) > 0;
    // Acting on a report (taking the module down) closes it: the senders are no longer kept.
    if (changed && !listed) this.db.prepare("delete from report_senders where module_id = ?").run(id);
    return changed;
  }

  // ── Review before listing (decided 2026-10-26) ─────────────────────────

  private zipPath(sha256: string): string {
    return path.join(this.zips, `${sha256}.zip`);
  }

  /** A stored zip by its hash, whatever its status; null when it is gone or is not what its name says. Private: only the maintainer's review reads it. */
  zipBytes(sha256: string): Buffer | null {
    if (!SHA256.test(sha256)) return null;
    const stored = this.storedZip(sha256);
    return typeof stored === "string" ? null : stored;
  }

  /** A stored zip; "gone" when there is no such file or it isn't what its name says, "unreadable" when reading it failed for now. */
  private storedZip(sha256: string): Buffer | "gone" | "unreadable" {
    try {
      const bytes = readFileSync(this.zipPath(sha256));
      return sha256Hex(bytes) === sha256 ? bytes : "gone";
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ENOENT" ? "gone" : "unreadable";
    }
  }

  /**
   * A stored zip's size and file list, from its directory on disk: nothing of the zip stays in memory, so the review page can
   * list every waiting version however big. Null when it's gone or its directory can't be read.
   */
  zipListing(sha256: string): { size: number; files: { name: string; size: number }[] } | null {
    if (!SHA256.test(sha256)) return null;
    let file: number | undefined;
    try {
      file = openSync(this.zipPath(sha256), "r");
      const opened = file;
      const size = fstatSync(opened).size;
      const read = (at: number, length: number) => {
        const out = Buffer.allocUnsafe(length);
        for (let done = 0; done < length; ) {
          const got = readSync(opened, out, done, length - done, at + done);
          if (got === 0) throw new ZipError("the zip is damaged");
          done += got;
        }
        return out;
      };
      return { size, files: zipDirectoryAt(size, read) };
    } catch {
      return null;
    } finally {
      if (file !== undefined) closeSync(file);
    }
  }

  /** The size of a version's kept zip on disk when it is the size the version says, without reading it; null otherwise. */
  keptZipSize(sha256: string): number | null {
    const row = this.db.prepare("select size from versions where sha256 = ? and zip_removed is null").get(sha256) as { size: number } | undefined;
    if (!row) return null;
    try {
      return statSync(this.zipPath(sha256)).size === row.size ? row.size : null;
    } catch {
      return null;
    }
  }

  private waitingOf(row: WaitingSql): WaitingVersion {
    return {
      sha256: row.sha256,
      id: row.module_id,
      version: row.version,
      size: row.size,
      owner: row.signer ?? row.owner,
      accountId: row.account_id,
      queuedAt: row.published_at,
      manifest: JSON.parse(row.manifest) as ModuleManifest,
      notes: JSON.parse(row.notes) as string[],
      readme: row.readme,
      screenshots: row.screenshots === null ? [] : (JSON.parse(row.screenshots) as CatalogScreenshot[]),
      icon: row.icon === null ? null : (JSON.parse(row.icon) as CatalogScreenshot),
      review: row.review === null ? { reasons: [], language: "en", token: null } : (JSON.parse(row.review) as ReviewInfo),
    };
  }

  private static readonly WAITING_SELECT =
    "select v.sha256, v.module_id, v.version, v.size, v.manifest, v.notes, v.published_at, v.account_id, v.signer, v.screenshots, v.icon, v.readme, v.review, m.owner from versions v join modules m on m.id = v.module_id where v.status = 'waiting'";

  /** The versions waiting for review, oldest first. */
  waitingVersions(): WaitingVersion[] {
    return (this.db.prepare(`${CatalogStore.WAITING_SELECT} order by v.seq`).all() as unknown as WaitingSql[]).map((row) => this.waitingOf(row));
  }

  /** One waiting version by its zip's hash, or null. */
  waitingVersion(sha256: string): WaitingVersion | null {
    const row = this.db.prepare(`${CatalogStore.WAITING_SELECT} and v.sha256 = ?`).get(sha256) as WaitingSql | undefined;
    return row ? this.waitingOf(row) : null;
  }

  /** How many versions an account has waiting. */
  waitingCount(accountId: string): number {
    return (this.db.prepare("select count(*) as n from versions where account_id = ? and status = 'waiting'").get(accountId) as { n: number }).n;
  }

  /** How many versions of a module are waiting. */
  waitingCountOfModule(moduleId: string): number {
    return (this.db.prepare("select count(*) as n from versions where module_id = ? and status = 'waiting'").get(moduleId) as { n: number }).n;
  }

  /**
   * Lists a waiting version, and counts its account as approved from now on. Null when no such version waits or its zip is gone.
   * With `relist`, a taken-down module comes back in the same step, so its older version is never served in between.
   */
  approve(sha256: string, now: Date = new Date(), { relist = false }: { relist?: boolean } = {}): WaitingVersion | null {
    const waiting = this.waitingVersion(sha256);
    // Checked on disk, not read: approving holds no zip in memory. A download still checks the file against its hash.
    if (!waiting || this.keptZipSize(sha256) === null) return null;
    this.db.exec("begin");
    try {
      this.db.prepare("update versions set status = 'listed', listed_at = ? where sha256 = ? and status = 'waiting'").run(now.toISOString(), sha256);
      if (relist) this.db.prepare("update modules set listed = 1 where id = ?").run(waiting.id);
      if (waiting.accountId) this.trustAccount(waiting.accountId, now);
      this.db.exec("commit");
    } catch (error) {
      this.db.exec("rollback");
      throw error;
    }
    return waiting;
  }

  /** Counts an account as approved: its next versions' first-module check passes (the other checks still run). */
  trustAccount(accountId: string, now: Date = new Date()): void {
    this.db.prepare("insert into trusted_accounts (account_id, since) values (?, ?) on conflict (account_id) do nothing").run(accountId, now.toISOString());
  }

  /**
   * Takes a waiting version away for good: its row, its zip and the pictures nothing else uses (withdrawn by its developer or
   * declined). A module left without any version goes too, unless it was taken down: that row is what keeps a new upload of it
   * from listing by itself. Null when no such version waits.
   */
  removeWaiting(sha256: string): WaitingVersion | null {
    const waiting = this.waitingVersion(sha256);
    if (!waiting) return null;
    this.db.prepare("delete from versions where sha256 = ? and status = 'waiting'").run(sha256);
    rmSync(this.zipPath(sha256), { force: true });
    if (!this.db.prepare("select 1 from versions where module_id = ?").get(waiting.id)) this.db.prepare("delete from modules where id = ? and listed = 1").run(waiting.id);
    for (const picture of [...waiting.screenshots, ...(waiting.icon ? [waiting.icon] : [])]) this.dropPictureIfUnused(picture);
    return waiting;
  }

  /** A version as a pull sees it: its module's owner key and the key that signed it, to tell who holds it; null without one. */
  pullTarget(sha256: string): { id: string; version: string; status: VersionStatus; owner: string; signer: string } | null {
    const row = this.db.prepare("select v.module_id, v.version, v.status, m.owner, coalesce(v.signer, m.owner) as signer from versions v join modules m on m.id = v.module_id where v.sha256 = ?").get(sha256) as
      | { module_id: string; version: string; status: VersionStatus; owner: string; signer: string }
      | undefined;
    return row ? { id: row.module_id, version: row.version, status: row.status, owner: row.owner, signer: row.signer } : null;
  }

  /**
   * Pulls a listed version (decided 2026-12-03); who may is the route's to check (catalog-publish.ts). It is never listed or
   * handed out again, and its row stays as 'pulled' with the reason and the time, so its number can't be used again
   * (versionConflict counts every row). Its zip stays, private, for reports and the maintainer until dropPulledZips() deletes
   * it. The version the catalog serves from then on, the newest other listed one, must still have its zip and be one players'
   * Tavora runs (`runs`: not blocked, its signer not revoked for it), so a module always has one to serve: otherwise
   * `last-version`, and taking a whole module down is for Tavora. Players who installed the pulled version keep it.
   */
  pull(sha256: string, reason: string | null, now: Date = new Date(), runs: (next: { sha256: string; signedSha256: string | null; signer: string }) => boolean = () => true): PullResult {
    const row = this.db.prepare("select v.module_id, v.version, v.status, v.manifest, m.listed from versions v join modules m on m.id = v.module_id where v.sha256 = ?").get(sha256) as
      | { module_id: string; version: string; status: VersionStatus; manifest: string; listed: number }
      | undefined;
    if (!row) return { refused: "not-found" };
    if (row.status !== "listed") return { refused: row.status };
    if (row.listed !== 1) return { refused: "taken-down" };
    const next = this.db
      .prepare("select v.version, v.sha256, v.signed_sha256, v.zip_removed, coalesce(v.signer, m.owner) as signer from versions v join modules m on m.id = v.module_id where v.module_id = ? and v.status = 'listed' and v.sha256 <> ? order by v.seq desc limit 1")
      .get(row.module_id, sha256) as { version: string; sha256: string; signed_sha256: string | null; zip_removed: string | null; signer: string } | undefined;
    if (!next || next.zip_removed !== null || !runs({ sha256: next.sha256, signedSha256: next.signed_sha256, signer: next.signer })) return { refused: "last-version" };
    this.db.prepare("update versions set status = 'pulled', pulled_at = ?, pull_reason = ? where sha256 = ? and status = 'listed'").run(now.toISOString(), reason, sha256);
    return { id: row.module_id, name: (JSON.parse(row.manifest) as ModuleManifest).name, version: row.version, current: next.version };
  }

  /**
   * Deletes the zips of versions pulled at least PULLED_ZIP_DAYS ago that no open report names, with the pictures nothing else
   * uses (of one module, or every one). Until then a pulled zip is kept, never served, for reports and the maintainer's look.
   * A zip is marked removed only once its file is really gone; one that can't be deleted now is tried again next time.
   */
  dropPulledZips(now: Date = new Date(), moduleId?: string): number {
    const before = new Date(now.getTime() - PULLED_ZIP_DAYS * 86_400_000).toISOString();
    const rows = this.db
      .prepare(
        `select sha256, screenshots, icon from versions v where status = 'pulled' and zip_removed is null and pulled_at <= ? and (? is null or module_id = ?)
         and not exists (select 1 from reports r where r.sha256 = v.sha256)`,
      )
      .all(before, moduleId ?? null, moduleId ?? null) as unknown as { sha256: string; screenshots: string | null; icon: string | null }[];
    let dropped = 0;
    for (const row of rows) {
      try {
        rmSync(this.zipPath(row.sha256), { force: true });
      } catch {
        continue;
      }
      if (existsSync(this.zipPath(row.sha256))) continue;
      this.db.prepare("update versions set zip_removed = ? where sha256 = ? and zip_removed is null").run(now.toISOString(), row.sha256);
      this.checkedZips.delete(row.sha256);
      dropped++;
      const pictures = [...(row.screenshots ? (JSON.parse(row.screenshots) as CatalogScreenshot[]) : []), ...(row.icon ? [JSON.parse(row.icon) as CatalogScreenshot] : [])];
      for (const picture of pictures) this.dropPictureIfUnused(picture);
    }
    return dropped;
  }

  /** Remembers a declined zip, so exactly this zip is not taken again. */
  recordDeclined(waiting: WaitingVersion, reason: string, note: string | null, now: Date = new Date()): void {
    this.db
      .prepare("insert into declined (sha256, module_id, version, account_id, reason, note, at) values (?, ?, ?, ?, ?, ?, ?) on conflict (sha256) do nothing")
      .run(waiting.sha256, waiting.id, waiting.version, waiting.accountId, reason, note, now.toISOString());
  }

  isDeclined(sha256: string): boolean {
    return this.db.prepare("select 1 from declined where sha256 = ?").get(sha256) !== undefined;
  }

  /**
   * Whether an account has had a version approved or listed: it has a listed version of its own, or a listed module
   * whose key it holds (accounts from before the review count as approved), or the maintainer approved one. Tavora's
   * own account counts once one of its modules is listed, its community modules included.
   */
  accountApproved(accountId: string, fingerprints: readonly string[]): boolean {
    if (this.db.prepare("select 1 from trusted_accounts where account_id = ?").get(accountId)) return true;
    if (this.db.prepare("select 1 from versions where account_id = ? and status = 'listed' limit 1").get(accountId)) return true;
    for (const fingerprint of fingerprints) {
      if (this.db.prepare("select 1 from versions v join modules m on m.id = v.module_id where v.status = 'listed' and coalesce(v.signer, m.owner) = ? limit 1").get(fingerprint)) return true;
    }
    return false;
  }

  /** A module's newest listed version (other than `except`), with what the checks compare a new one to; null when it has none. */
  previousListed(moduleId: string, except?: string): { version: string; manifest: ModuleManifest; icon: CatalogScreenshot | null; screenshots: CatalogScreenshot[] } | null {
    const row = this.db
      .prepare("select version, manifest, icon, screenshots from versions where module_id = ? and status = 'listed' and sha256 is not ? order by seq desc limit 1")
      .get(moduleId, except ?? null) as { version: string; manifest: string; icon: string | null; screenshots: string | null } | undefined;
    return row
      ? {
          version: row.version,
          manifest: JSON.parse(row.manifest) as ModuleManifest,
          icon: row.icon === null ? null : (JSON.parse(row.icon) as CatalogScreenshot),
          screenshots: row.screenshots === null ? [] : (JSON.parse(row.screenshots) as CatalogScreenshot[]),
        }
      : null;
  }

  /** The account that uploaded a module's newest version, or null for one added by hand. */
  accountOfModule(moduleId: string): string | null {
    const row = this.db.prepare("select account_id from versions where module_id = ? and account_id is not null order by seq desc limit 1").get(moduleId) as { account_id: string } | undefined;
    return row?.account_id ?? null;
  }

  /** The language an account's newest upload asked for ("en" or "de"), for emails nobody asked in a request. */
  languageOf(accountId: string): string {
    const row = this.db.prepare("select review from versions where account_id = ? and review is not null order by seq desc limit 1").get(accountId) as { review: string } | undefined;
    return row ? ((JSON.parse(row.review) as Partial<ReviewInfo>).language ?? "en") : "en";
  }

  /**
   * Every other publisher's listed module (its newest listed version) as id and names, translated names too. Waiting versions are
   * left out, so a copy that waits never makes the original's developer wait.
   */
  othersNames(self: { moduleId: string; accountId: string | null; fingerprints: readonly string[] }): { id: string; names: string[] }[] {
    const rows = this.db
      .prepare(
        `select v.module_id, v.account_id, v.manifest, coalesce(v.signer, m.owner) as signer from versions v join modules m on m.id = v.module_id
         where v.status = 'listed' and v.seq = (select max(seq) from versions where module_id = v.module_id and status = 'listed')`,
      )
      .all() as unknown as { module_id: string; account_id: string | null; manifest: string; signer: string }[];
    return rows
      .filter((row) => !isOfficialId(row.module_id) && row.module_id !== self.moduleId && (self.accountId === null || row.account_id !== self.accountId) && !self.fingerprints.includes(row.signer))
      .map((row) => {
        const manifest = JSON.parse(row.manifest) as ModuleManifest;
        return { id: row.module_id, names: [manifest.name, ...Object.values(manifest.translations ?? {}).flatMap((translation) => translation.name ?? [])] };
      });
  }

  /**
   * The other publisher's version whose files share the most bytes with `hashes` (see copyHashes), as a share of them from 0 to 1;
   * null when no other publisher's version has a file in common. Only stored hashes are compared, so nothing is unpacked next to
   * an upload: versions from before they were kept get them from backfillSignedHashes() at the server's start.
   */
  mostSimilar(self: { moduleId: string; accountId: string | null; fingerprints: readonly string[] }, hashes: readonly [string, number][]): { id: string; version: string; share: number } | null {
    const total = hashes.reduce((sum, [, size]) => sum + size, 0);
    if (total === 0) return null;
    const rows = this.db
      .prepare(
        `select v.module_id, v.version, v.account_id, v.file_hashes, coalesce(v.signer, m.owner) as signer
         from versions v join modules m on m.id = v.module_id where v.status = 'listed' and v.file_hashes is not null`,
      )
      .all() as unknown as { module_id: string; version: string; account_id: string | null; file_hashes: string; signer: string }[];
    let best: { id: string; version: string; share: number } | null = null;
    for (const row of rows) {
      if (isOfficialId(row.module_id) || row.module_id === self.moduleId || (self.accountId !== null && row.account_id === self.accountId) || self.fingerprints.includes(row.signer)) continue;
      const theirs = JSON.parse(row.file_hashes) as [string, number][];
      const known = new Set(theirs.map(([hash]) => hash));
      const shared = hashes.reduce((sum, [hash, size]) => (known.has(hash) ? sum + size : sum), 0);
      if (shared > 0 && (!best || shared / total > best.share)) best = { id: row.module_id, version: row.version, share: shared / total };
    }
    return best;
  }

  /**
   * Other publishers' listed versions that keep their zip but have no stored hashes (a backfill couldn't read them): a new
   * upload can't be told apart from them, so it waits for a person.
   */
  uncomparedVersions(self: { moduleId: string; accountId: string | null; fingerprints: readonly string[] }): { id: string; version: string }[] {
    const rows = this.db
      .prepare(
        `select v.module_id, v.version, v.account_id, coalesce(v.signer, m.owner) as signer from versions v join modules m on m.id = v.module_id
         where v.status = 'listed' and v.file_hashes is null and v.zip_removed is null order by v.seq`,
      )
      .all() as unknown as { module_id: string; version: string; account_id: string | null; signer: string }[];
    return rows
      .filter((row) => !isOfficialId(row.module_id) && row.module_id !== self.moduleId && !(self.accountId !== null && row.account_id === self.accountId) && !self.fingerprints.includes(row.signer))
      .map((row) => ({ id: row.module_id, version: row.version }));
  }

  /** A taken-down module with a version waiting: listing it alone would serve the old version again, so that version goes first. */
  replacementWaits(id: string): boolean {
    if (!this.isTakenDown(id)) return false;
    return this.db.prepare("select 1 from versions where module_id = ? and status = 'waiting' and seq > (select coalesce(max(seq), 0) from versions where module_id = ? and status = 'listed') limit 1").get(id, id) !== undefined;
  }

  /** The newest listed version that came after this one, or null. Approving and listing this one would serve that one, not it. */
  newerListedVersion(sha256: string): string | null {
    const row = this.db
      .prepare("select newer.version from versions this join versions newer on newer.module_id = this.module_id and newer.seq > this.seq and newer.status = 'listed' where this.sha256 = ? order by newer.seq desc limit 1")
      .get(sha256) as { version: string } | undefined;
    return row?.version ?? null;
  }

  /** The ids of every module an account's keys or uploads made, listed or not. */
  modulesOfAccount(accountId: string, fingerprints: readonly string[]): string[] {
    const ids = new Set((this.db.prepare("select distinct module_id from versions where account_id = ?").all(accountId) as unknown as { module_id: string }[]).map((row) => row.module_id));
    for (const fingerprint of fingerprints) {
      const rows = this.db.prepare("select distinct m.id from modules m join versions v on v.module_id = m.id where m.owner = ? or v.signer = ?").all(fingerprint, fingerprint) as unknown as { id: string }[];
      for (const row of rows) ids.add(row.id);
    }
    return [...ids];
  }

  /** Delists these modules; returns those that were listed (and so are the ones to list again later). */
  unlistAll(ids: readonly string[]): string[] {
    const done = ids.filter((id) => Number(this.db.prepare("update modules set listed = 0 where id = ? and listed = 1").run(id).changes) > 0);
    for (const id of ids) this.db.prepare("delete from report_senders where module_id = ?").run(id);
    return done;
  }

  /** A waiting version's picture for the maintainer's review: only one a waiting version names. */
  waitingPicture(sha256: string, type: string): Buffer | null {
    if (!SHA256.test(sha256) || (type !== "png" && type !== "webp")) return null;
    const pattern = `%"${sha256}"%`;
    if (!this.db.prepare("select 1 from versions where status = 'waiting' and (screenshots like ? or icon like ?)").get(pattern, pattern)) return null;
    try {
      const bytes = readFileSync(path.join(this.shots, `${sha256}.${type}`));
      return sha256Hex(bytes) === sha256 ? bytes : null;
    } catch {
      return null;
    }
  }

  /** The listed modules' newest versions that still have their zip, for the one-time run of the checks over what is already live. */
  liveVersions(): { id: string; version: string; sha256: string; owner: string; accountId: string | null; manifest: ModuleManifest }[] {
    return (
      this.db
        .prepare(
          `select m.id, v.version, v.sha256, coalesce(v.signer, m.owner) as owner, v.account_id, v.manifest
           from modules m join versions v on v.seq = (select max(seq) from versions where module_id = m.id and status = 'listed')
           where m.listed = 1 and v.zip_removed is null order by m.id`,
        )
        .all() as unknown as { id: string; version: string; sha256: string; owner: string; account_id: string | null; manifest: string }[]
    ).map((row) => ({ id: row.id, version: row.version, sha256: row.sha256, owner: row.owner, accountId: row.account_id, manifest: JSON.parse(row.manifest) as ModuleManifest }));
  }

  /**
   * The module and version of a zip the catalog has or had, by the zip's hash or by the hash of what its signature covers
   * (signed_sha256); null when it never had it. `sha256` is always the zip's own hash, `signedSha256` null when unknown.
   */
  versionBySha(sha256: string): { id: string; name: string; version: string; sha256: string; signedSha256: string | null } | null {
    const row = this.db.prepare("select module_id, version, manifest, sha256, signed_sha256 from versions where sha256 = ? or signed_sha256 = ? order by sha256 = ? desc, seq limit 1").get(sha256, sha256, sha256) as
      | { module_id: string; version: string; manifest: string; sha256: string; signed_sha256: string | null }
      | undefined;
    return row ? { id: row.module_id, name: (JSON.parse(row.manifest) as { name: string }).name, version: row.version, sha256: row.sha256, signedSha256: row.signed_sha256 } : null;
  }

  /**
   * Fills signed_sha256 from the stored zip for every version still without one (versions from before the column, S7), and
   * file_hashes for the copy check the same way, so no upload ever has to unpack an older zip for it.
   * Safe to run again: it only reads rows that are still null and never changes a filled one. A zip it can't use (removed
   * to make room, missing, not what its name says, unreadable, or without a readable signature) is skipped and reported,
   * and the rest still go in. The server runs it at every start; `catalog backfill-signed` runs it by hand.
   *
   * A zip is unpacked one file at a time, with memory handed back between big ones, and the zip being read is noted first.
   * A run can die there for any reason (a restart, the service's memory limit), so one death proves nothing about the zip and
   * the next run reads it again. With `skipStalled` (the server's start, so it can't loop on it) a zip that was being read at
   * two deaths in a row is left alone for a day, then tried again; a clean read forgets it. Without it (the command, which has
   * no such limit) it is always tried. With `skipStalled` a zip whose biggest file doesn't fit `memoryLimit` next to the zip is
   * skipped too, unread, so the server's start never goes near its memory limit for one.
   *
   * A zip that's gone (no such file, or not what its name says) is marked as removed, so one lost file doesn't make every
   * other publisher's upload wait in the copy check. The mark says so (`missing:`), and a run that finds the right file back
   * takes it off again. A zip that only couldn't be read right now keeps counting as not compared.
   */
  backfillSignedHashes({ skipStalled = false, memoryLimit = UPLOAD_MEMORY_BYTES, now = Date.now() }: { skipStalled?: boolean; memoryLimit?: number; now?: number } = {}): { filled: number; skipped: { sha256: string; id: string; version: string; reason: string }[] } {
    const stalled = stalledZips(this.getState(BACKFILL_STALLED));
    const saveStalled = () => this.setState(BACKFILL_STALLED, JSON.stringify(stalled));
    const died = this.getState(BACKFILL_READING);
    if (died) {
      stalled[died] = { deaths: (stalled[died]?.deaths ?? 0) + 1, at: now };
      saveStalled();
      this.setState(BACKFILL_READING, "");
    }
    const rows = this.db
      .prepare("select sha256, module_id, version, zip_removed from versions where signed_sha256 is null or (file_hashes is null and (zip_removed is null or zip_removed like ?)) order by seq")
      .all(`${MISSING_ZIP}%`) as unknown as {
      sha256: string;
      module_id: string;
      version: string;
      zip_removed: string | null;
    }[];
    const fill = this.db.prepare("update versions set signed_sha256 = ? where sha256 = ? and signed_sha256 is null");
    const fillCopies = this.db.prepare("update versions set file_hashes = ? where sha256 = ? and file_hashes is null");
    const markGone = this.db.prepare("update versions set zip_removed = ? where sha256 = ? and zip_removed is null");
    const markBack = this.db.prepare("update versions set zip_removed = null where sha256 = ? and zip_removed like ?");
    let filled = 0;
    const skipped: { sha256: string; id: string; version: string; reason: string }[] = [];
    for (const row of rows) {
      const skip = (reason: string) => skipped.push({ sha256: row.sha256, id: row.module_id, version: row.version, reason });
      if (row.zip_removed !== null && !row.zip_removed.startsWith(MISSING_ZIP)) {
        skip(REMOVED_ZIP);
        continue;
      }
      const mark = stalled[row.sha256];
      if (skipStalled && mark && mark.deaths >= BACKFILL_DEATHS && now - mark.at < BACKFILL_RETRY_MS) {
        skip("an earlier run stopped while reading its zip; try `catalog backfill-signed`");
        continue;
      }
      this.setState(BACKFILL_READING, row.sha256);
      // In a function of its own, so nothing here still refers to the zip when its memory is handed back below.
      const read = this.hashesFromZip(row.sha256, skipStalled ? memoryLimit : Infinity);
      this.setState(BACKFILL_READING, "");
      if (read.heldBytes >= FREE_AFTER_BYTES) freeMemory();
      if ("refused" in read) {
        // The zip is exactly what was uploaded and can't be read: nothing can install it, so there is nothing to compare with.
        try {
          if (read.unreadable) fillCopies.run("[]", row.sha256);
          if (read.gone) markGone.run(`${MISSING_ZIP}${new Date(now).toISOString()}`, row.sha256);
        } catch {
          // Tried again at the next start; the zip is named below either way.
        }
        skip(read.refused);
        continue;
      }
      const { hash, copies } = read;
      // The right file is back (from a backup, say).
      if (row.zip_removed !== null) markBack.run(row.sha256, `${MISSING_ZIP}%`);
      if (mark) {
        delete stalled[row.sha256];
        saveStalled();
      }
      try {
        const copiesFilled = Number(fillCopies.run(copies, row.sha256).changes) > 0;
        if (hash === null) {
          skip("its zip has no readable signature");
          continue;
        }
        if (Number(fill.run(hash, row.sha256).changes) > 0 || copiesFilled) filled++;
      } catch (error) {
        skip(`it couldn't be saved: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return { filled, skipped };
  }

  /** A stored zip's signed hash and file hashes, unpacking one file at a time; or why it can't give them. */
  private hashesFromZip(sha256: string, memoryLimit: number): ({ hash: string | null; copies: string } | { refused: string; unreadable?: boolean; gone?: boolean }) & { heldBytes: number } {
    const bytes = this.storedZip(sha256);
    if (typeof bytes === "string") return { refused: "its zip is missing or not what its name says", gone: bytes === "gone", heldBytes: 0 };
    if (largestHold(bytes) > memoryLimit) return { refused: "its zip is too big to read while the server starts; try `catalog backfill-signed`", heldBytes: bytes.length };
    let heldBytes = bytes.length;
    try {
      const hashes: [string, number][] = [];
      let signature: ZipFile[] = [];
      let unfreed = 0;
      for (const file of zipFiles(bytes)) {
        if (file.name === SIGNATURE_FILE) signature = file.data.length <= MAX_SIGNATURE_BYTES ? [file] : [];
        hashes.push(...copyHashes([file]));
        heldBytes += file.data.length;
        unfreed += file.data.length;
        if (unfreed >= FREE_AFTER_BYTES) {
          freeMemory();
          unfreed = 0;
        }
      }
      return { hash: signedHash(signature), copies: JSON.stringify(hashes), heldBytes };
    } catch (error) {
      return { refused: `its zip can't be read: ${error instanceof Error ? error.message : String(error)}`, unreadable: error instanceof ZipError, heldBytes };
    }
  }

  /** A saved note of the catalog (the one-time run's results), or null. */
  getState(name: string): string | null {
    return (this.db.prepare("select value from catalog_state where name = ?").get(name) as { value: string } | undefined)?.value ?? null;
  }

  setState(name: string, value: string): void {
    this.db.prepare("insert into catalog_state (name, value) values (?, ?) on conflict (name) do update set value = excluded.value").run(name, value);
  }

  /**
   * Records a user's report of a zip. Only a zip the catalog lists or a pulled one, under that module id and key
   * (the module's owner, or the key that signed that version), can be reported. Reports hide nothing: a person decides on the admin page (C12).
   */
  report(input: { id: string; owner: string; sha256: string }, now: Date = new Date(), sender?: { accountId: string; reason: string | null; note: string | null }): boolean {
    const known = this.db
      // A pulled version too: players who installed it still run it, and its zip is kept while a report is open.
      .prepare("select 1 from versions v join modules m on m.id = v.module_id where v.sha256 = ? and m.id = ? and (m.owner = ? or v.signer = ?) and m.listed = 1 and v.status in ('listed', 'pulled')")
      .get(input.sha256, input.id, input.owner, input.owner);
    if (!known) return false;
    // One report per account and zip: pressing again only updates its reason and note.
    const again = sender
      ? (this.db.prepare("select id from report_senders where sha256 = ? and account_id = ? order by id desc limit 1").get(input.sha256, sender.accountId) as { id: number } | undefined)
      : undefined;
    if (again && sender) {
      this.db.prepare("update report_senders set reason = ?, note = ?, at = ? where id = ?").run(sender.reason, sender.note, now.getTime(), again.id);
      return true;
    }
    const at = now.toISOString();
    this.db
      .prepare("insert into reports (sha256, module_id, owner, count, first_at, last_at) values (?, ?, ?, 1, ?, ?) on conflict (sha256) do update set count = count + 1, last_at = excluded.last_at")
      .run(input.sha256, input.id, input.owner, at, at);
    if (sender) {
      this.db
        .prepare("insert into report_senders (sha256, module_id, account_id, reason, note, at) values (?, ?, ?, ?, ?, ?)")
        .run(input.sha256, input.id, sender.accountId, sender.reason, sender.note, now.getTime());
    }
    return true;
  }

  /** Who reported a zip while its report is open, oldest first. */
  reporters(sha256: string): { accountId: string; reason: string | null; note: string | null; at: number }[] {
    return (this.db.prepare("select account_id, reason, note, at from report_senders where sha256 = ? order by id").all(sha256) as unknown as { account_id: string; reason: string | null; note: string | null; at: number }[]).map((row) => ({
      accountId: row.account_id,
      reason: row.reason,
      note: row.note,
      at: row.at,
    }));
  }

  /** Deletes an account's reports as a sender; the counts stay. */
  forgetReporter(accountId: string): void {
    this.db.prepare("delete from report_senders where account_id = ?").run(accountId);
  }

  /** Counts installs of a listed module from Browse (one by default; the dev seed adds a module's whole history in one write). Nothing about the user is kept. */
  countInstall(id: string, times = 1): boolean {
    if (!this.isListedWithVersion(id)) return false;
    this.db.prepare("insert into installs (module_id, count) values (?, ?) on conflict (module_id) do update set count = count + excluded.count").run(id, times);
    return true;
  }

  /** Whether a module is listed with at least one listed version: the modules an install from Browse counts for. */
  isListedWithVersion(id: string): boolean {
    return Boolean(this.db.prepare("select 1 from modules m where m.id = ? and m.listed = 1 and exists (select 1 from versions where module_id = m.id and status = 'listed')").get(id));
  }

  /** Whether a module is in the catalog and listed. */
  isListed(id: string): boolean {
    return Boolean(this.db.prepare("select 1 from modules where id = ? and listed = 1").get(id));
  }

  /** How many times a module was installed from Browse. */
  installCount(id: string): number {
    return (this.db.prepare("select count from installs where module_id = ?").get(id) as { count: number } | undefined)?.count ?? 0;
  }

  /** Whether a key's owner may be told about reports now: at most once a day. Saying yes counts as telling. */
  takeReportNotice(owner: string, now: Date = new Date()): boolean {
    const last = this.db.prepare("select notified_at from report_notices where owner = ?").get(owner) as { notified_at: string } | undefined;
    if (last && now.getTime() - Date.parse(last.notified_at) < 86_400_000) return false;
    this.db.prepare("insert into report_notices (owner, notified_at) values (?, ?) on conflict (owner) do update set notified_at = excluded.notified_at").run(owner, now.toISOString());
    return true;
  }

  /** The notice takeReportNotice said yes to at `at` didn't go out: the owner may be told again. */
  giveBackReportNotice(owner: string, at: Date): void {
    this.db.prepare("delete from report_notices where owner = ? and notified_at = ?").run(owner, at.toISOString());
  }

  /**
   * Marks the catalog as full (an upload was refused for room) and says whether the maintainer may be
   * told now: at most once a day. Saying yes counts as telling.
   */
  markFull(now: Date = new Date()): boolean {
    const at = now.toISOString();
    this.db.prepare("insert into catalog_state (name, value) values ('full_since', ?) on conflict (name) do nothing").run(at);
    const last = this.db.prepare("select value from catalog_state where name = 'full_notified_at'").get() as { value: string } | undefined;
    if (last && now.getTime() - Date.parse(last.value) < 86_400_000) return false;
    this.db.prepare("insert into catalog_state (name, value) values ('full_notified_at', ?) on conflict (name) do update set value = excluded.value").run(at);
    return true;
  }

  /** The notice markFull said yes to at `at` didn't go out: the maintainer may be told again. */
  giveBackFullNotice(at: Date): void {
    this.db.prepare("delete from catalog_state where name = 'full_notified_at' and value = ?").run(at.toISOString());
  }

  /** An upload fit again: the catalog is no longer full. */
  clearFull(): void {
    this.db.exec("delete from catalog_state where name = 'full_since'");
  }

  /** Since when uploads are refused for room (ISO time), or null while there is room. */
  fullSince(): string | null {
    return (this.db.prepare("select value from catalog_state where name = 'full_since'").get() as { value: string } | undefined)?.value ?? null;
  }

  /** Open reports, most reported first, with what the maintainer needs to decide. */
  reports(): CatalogReport[] {
    return (
      this.db
        .prepare(
          `select r.sha256, r.module_id, r.owner, r.count, r.first_at, r.last_at, v.version, v.manifest, m.listed
           from reports r join versions v on v.sha256 = r.sha256 join modules m on m.id = r.module_id
           order by r.count desc, r.last_at desc`,
        )
        .all() as unknown as { sha256: string; module_id: string; owner: string; count: number; first_at: string; last_at: string; version: string; manifest: string; listed: number }[]
    ).map((row) => ({
      sha256: row.sha256,
      id: row.module_id,
      name: (JSON.parse(row.manifest) as ModuleManifest).name,
      version: row.version,
      owner: row.owner,
      count: row.count,
      firstAt: row.first_at,
      lastAt: row.last_at,
      listed: row.listed === 1,
    }));
  }

  /** Closes a report once a person has looked at it. */
  dismissReport(sha256: string): boolean {
    this.db.prepare("delete from report_senders where sha256 = ?").run(sha256);
    return Number(this.db.prepare("delete from reports where sha256 = ?").run(sha256).changes) > 0;
  }

  /** Whether any module, listed or not, has an id under this prefix. */
  hasModuleUnder(prefix: string): boolean {
    return this.db.prepare("select 1 from modules where substr(id, 1, ?) = ? limit 1").get(prefix.length + 1, `${prefix}.`) !== undefined;
  }

  /** The publisher keys of every module, listed or not, whose id is under this prefix. */
  ownersUnder(prefix: string): string[] {
    return (this.db.prepare("select distinct owner from modules where substr(id, 1, ?) = ?").all(prefix.length + 1, `${prefix}.`) as unknown as { owner: string }[]).map((row) => row.owner);
  }

  /** Every module, listed or not, for the maintainer. */
  modules(): CatalogModuleRow[] {
    return (
      this.db
        .prepare(
          `select m.id, m.owner, m.listed,
             sum(case when v.status = 'listed' then 1 else 0 end) as versions,
             sum(case when v.status = 'waiting' then 1 else 0 end) as waiting,
             (select version from versions where module_id = m.id and status = 'listed' order by seq desc limit 1) as latest
           from modules m join versions v on v.module_id = m.id group by m.id order by m.id`,
        )
        .all() as unknown as { id: string; owner: string; listed: number; versions: number; waiting: number; latest: string | null }[]
    ).map((row) => ({ ...row, listed: row.listed === 1 }));
  }

  /** What the checks said about a version, listed or not (the admin page shows it); null when nothing was kept. */
  versionReview(sha256: string): ReviewInfo | null {
    const row = this.db.prepare("select review from versions where sha256 = ?").get(sha256) as { review: string | null } | undefined;
    return row?.review ? (JSON.parse(row.review) as ReviewInfo) : null;
  }

  /** Every module, listed or not, with its versions, installs and stored bytes, for the admin panel. */
  adminModules(): AdminModule[] {
    const rows = this.db.prepare("select id, owner, listed, created_at from modules order by id").all() as unknown as { id: string; owner: string; listed: number; created_at: string }[];
    const versions = this.db
      .prepare("select module_id, version, sha256, manifest, notes, size, published_at, zip_removed, icon, status, pulled_at, pull_reason from versions order by seq desc")
      .all() as unknown as {
      module_id: string;
      version: string;
      sha256: string;
      manifest: string;
      notes: string;
      size: number;
      published_at: string;
      zip_removed: string | null;
      icon: string | null;
      status: VersionStatus;
      pulled_at: string | null;
      pull_reason: string | null;
    }[];
    const installs = new Map((this.db.prepare("select module_id, count from installs").all() as unknown as { module_id: string; count: number }[]).map((row) => [row.module_id, row.count]));
    return rows.map((row) => {
      const own = versions.filter((version) => version.module_id === row.id);
      const newest = own[0] ? (JSON.parse(own[0].manifest) as ModuleManifest) : null;
      return {
        id: row.id,
        name: newest?.name ?? row.id,
        owner: row.owner,
        listed: row.listed === 1,
        createdAt: row.created_at,
        installs: installs.get(row.id) ?? 0,
        storedBytes: own.filter((version) => version.zip_removed === null).reduce((sum, version) => sum + version.size, 0),
        icon: own[0]?.icon ? (JSON.parse(own[0].icon) as CatalogScreenshot) : null,
        leaderboards: newest?.leaderboards ?? null,
        versions: own.map((version) => ({
          version: version.version,
          sha256: version.sha256,
          publishedAt: version.published_at,
          size: version.size,
          zipKept: version.zip_removed === null,
          status: version.status,
          notes: JSON.parse(version.notes) as string[],
          pulledAt: version.pulled_at,
          pullReason: version.pull_reason,
        })),
      };
    });
  }

  /**
   * The listed modules at their newest version: all, those for one game (and any game), or those for a personal workspace.
   * Tavora's own modules (`tavora.*`) are left out unless `official` is set.
   */
  index(filter: CatalogFilter = {}, { official = false }: { official?: boolean } = {}): CatalogEntry[] {
    const entries = (this.db.prepare(`${LATEST} order by m.id`).all() as unknown as VersionSql[]).map(entryOf).filter((entry) => official || !isOfficialId(entry.id));
    if ("game" in filter) return entries.filter((entry) => entry.games.length === 0 || entry.games.includes(filter.game));
    if ("personal" in filter) return entries.filter((entry) => entry.personalWorkspaces);
    return entries;
  }

  /**
   * A listed module at its newest version, with its readme and every listed or pulled version, newest first: a listed one with
   * its zip and whether that is still handed out, a pulled one with its developer's reason.
   */
  module(id: string): { module: CatalogEntry; versions: CatalogVersion[]; readme: string | null } | null {
    const row = this.db.prepare(`${LATEST} and m.id = ?`).get(id) as VersionSql | undefined;
    if (!row) return null;
    const readme = (this.db.prepare("select readme from versions where sha256 = ?").get(row.sha256) as { readme: string | null }).readme;
    const versions = (
      this.db
        .prepare("select version, published_at, notes, sha256, size, zip_removed, status, pulled_at, pull_reason from versions where module_id = ? and status in ('listed', 'pulled') order by seq desc")
        .all(id) as unknown as { version: string; published_at: string; notes: string; sha256: string; size: number; zip_removed: string | null; status: VersionStatus; pulled_at: string | null; pull_reason: string | null }[]
    ).map((version): CatalogVersion => {
      const shown = { version: version.version, publishedAt: version.published_at, notes: JSON.parse(version.notes) as string[] };
      if (version.status === "pulled") return { ...shown, available: false, pulled: true, reason: version.pull_reason, pulledAt: version.pulled_at ?? version.published_at };
      return { ...shown, sha256: version.sha256, size: version.size, available: version.zip_removed === null, pulled: false };
    });
    return { module: entryOf(row), versions, readme };
  }

  /**
   * Stores a signed list as it is. It must be JSON and at most MAX_LIST_BYTES; its signature is the
   * app's to check, against the catalogue key the service never holds.
   */
  setList(name: SignedList, bytes: Buffer): void {
    if (bytes.length > MAX_LIST_BYTES) throw new CatalogError(`A signed list may be at most ${MAX_LIST_BYTES} bytes.`);
    try {
      JSON.parse(bytes.toString("utf8"));
    } catch {
      throw new CatalogError("That is not JSON. Upload the file tavora-catalog-sign wrote, unchanged.");
    }
    const target = path.join(this.lists, `${name}.json`);
    writeFileAtomicSync(target, bytes);
  }

  /** A signed list's bytes as they were stored, or null before there is one. */
  list(name: SignedList): Buffer | null {
    try {
      return readFileSync(path.join(this.lists, `${name}.json`));
    } catch {
      return null;
    }
  }

  /** A module's icon by its hash and type, listed or not: for the admin panel only. */
  iconFile(sha256: string, type: string): Buffer | null {
    if (!SHA256.test(sha256) || (type !== "png" && type !== "webp")) return null;
    if (!this.db.prepare("select 1 from versions where icon like ?").get(`%"${sha256}"%`)) return null;
    try {
      const bytes = readFileSync(path.join(this.shots, `${sha256}.${type}`));
      return sha256Hex(bytes) === sha256 ? bytes : null;
    } catch {
      return null;
    }
  }

  /**
   * A picture (screenshot or icon) of a listed module's newest version by its hash and type, or null.
   * Only the newest version's pictures are handed out, and none of a delisted module.
   */
  picture(sha256: string, type: string): Buffer | null {
    if (!SHA256.test(sha256) || (type !== "png" && type !== "webp")) return null;
    const pattern = `%"${sha256}"%`;
    const listed = (this.db.prepare(`${LATEST} and (v.screenshots like ? or v.icon like ?)`).all(pattern, pattern) as unknown as VersionSql[])
      .some((row) => {
        const entry = entryOf(row);
        return [...entry.screenshots, ...(entry.icon ? [entry.icon] : [])].some((shot) => shot.sha256 === sha256 && shot.type === type);
      });
    if (!listed) return null;
    try {
      const bytes = readFileSync(path.join(this.shots, `${sha256}.${type}`));
      return sha256Hex(bytes) === sha256 ? bytes : null;
    } catch {
      return null;
    }
  }

  /**
   * A zip of a listed module to send from disk, or null, under the same rules as zip(). Its hash is checked by reading the file
   * through a small buffer, once per version of the file on disk, and the stream then holds one chunk at a time however slow
   * the client is. Nothing is opened until the stream is read, so an answer nobody reads leaves no file open.
   */
  async openZip(sha256: string): Promise<{ size: number; stream: () => ReadableStream<Uint8Array> } | null> {
    if (!SHA256.test(sha256)) return null;
    const servable = () =>
      this.db
        .prepare("select v.size, v.zip_removed from versions v join modules m on m.id = v.module_id where v.sha256 = ? and m.listed = 1 and (v.zip_removed is null or v.zip_removed like ?) and v.status = 'listed'")
        .get(sha256, `${MISSING_ZIP}%`) as { size: number; zip_removed: string | null } | undefined;
    const row = servable();
    if (!row || !(await this.fileIsIntact(sha256, row.size))) return null;
    // Taken down, or pruned, while the file was being checked.
    const now = servable();
    if (!now) return null;
    // A zip found gone earlier whose right file is back: it is served, and takes its place again as soon as there's room.
    if (now.zip_removed !== null) this.restoreMarkedZip(sha256, now.size);
    return { size: now.size, stream: () => fileStream(this.zipPath(sha256), now.size) };
  }

  /** Whether a zip's file has this size and its hash, read through a small buffer, once per version of the file on disk. */
  private async fileIsIntact(sha256: string, size: number): Promise<boolean> {
    const target = this.zipPath(sha256);
    let stamp: string;
    try {
      const info = await stat(target);
      if (info.size !== size) return false;
      stamp = `${info.size}:${info.mtimeMs}`;
    } catch {
      return false;
    }
    if (this.checkedZips.get(sha256) === stamp) return true;
    // Clients asking at once share one read of the file.
    let check = this.checkingZips.get(`${sha256}:${stamp}`);
    if (!check) {
      check = fileSha256(target).then((hash) => hash === sha256, () => false);
      this.checkingZips.set(`${sha256}:${stamp}`, check);
      void check.finally(() => this.checkingZips.delete(`${sha256}:${stamp}`));
    }
    if (!(await check)) return false;
    this.checkedZips.set(sha256, stamp);
    return true;
  }

  /**
   * Whether a waiting version's zip can be approved, by its hash: "ok", "gone" (missing or damaged), or "busy" when its right
   * file is back but there's no memory right now to read its hashes. Awaited before Approve's other checks, so nothing is
   * awaited between those and approve().
   */
  async waitingZipState(sha256: string): Promise<"ok" | "gone" | "busy"> {
    const row = this.db.prepare("select size, zip_removed from versions where sha256 = ? and status = 'waiting'").get(sha256) as { size: number; zip_removed: string | null } | undefined;
    if (!row || (row.zip_removed !== null && !row.zip_removed.startsWith(MISSING_ZIP))) return "gone";
    if (!(await this.fileIsIntact(sha256, row.size))) return "gone";
    if (row.zip_removed === null) return "ok";
    return this.restoreMarkedZip(sha256, row.size) ? "ok" : "busy";
  }

  /**
   * Takes the "gone" mark off a zip whose right file is back, and fills the hashes it lacks, in one step, so it counts in the
   * copy check again. It unpacks in the memory uploads share; false when there's no room now, and it stays marked.
   */
  private restoreMarkedZip(sha256: string, size: number): boolean {
    const files = this.zipListing(sha256)?.files ?? [];
    const needed = size + Math.max(0, ...files.map((file) => file.size));
    const ticket = uploadMemory.take(needed);
    if (!ticket) return false;
    try {
      const read = this.hashesFromZip(sha256, Infinity);
      if ("refused" in read && !read.unreadable) return false;
      // Unreadable by any installer: there's nothing to compare with, as in the backfill.
      const [copies, hash] = "refused" in read ? ["[]", null] : [read.copies, read.hash];
      this.db.prepare("update versions set file_hashes = coalesce(file_hashes, ?), signed_sha256 = coalesce(signed_sha256, ?), zip_removed = null where sha256 = ? and zip_removed like ?").run(copies, hash, sha256, `${MISSING_ZIP}%`);
      return true;
    } catch {
      // A database that can't be written right now must not turn a good download into an error; it stays marked.
      return false;
    } finally {
      ticket.release();
      if (needed >= FREE_AFTER_BYTES) setImmediate(freeMemory);
    }
  }

  /** A zip of a listed module by its hash, or null. A delisted module's zips are not handed out. */
  zip(sha256: string): Buffer | null {
    if (!SHA256.test(sha256)) return null;
    const listed = this.db.prepare("select 1 from versions v join modules m on m.id = v.module_id where v.sha256 = ? and m.listed = 1 and v.zip_removed is null and v.status = 'listed'").get(sha256);
    if (!listed) return null;
    try {
      const bytes = readFileSync(path.join(this.zips, `${sha256}.zip`));
      // Never hand out a file that is not what its name says.
      return sha256Hex(bytes) === sha256 ? bytes : null;
    } catch {
      return null;
    }
  }
}

/**
 * The filter a request asks for: `?game=<id>`, `?personal=1` (modules for a personal workspace), or neither for the
 * whole catalog. Tavora 0.21.42 and older ask for the personal ones as `?workspace=1`; Tavora keeps answering it, so those versions still get the right list.
 */
export function catalogFilter(game: string | undefined, personal: string | undefined, oldPersonal?: string): CatalogFilter | null {
  if ([game, personal, oldPersonal].filter((value) => value !== undefined).length > 1) return null;
  if (game !== undefined) return isGameId(game) ? { game } : null;
  const asked = personal ?? oldPersonal;
  if (asked !== undefined) return asked === "1" ? { personal: true } : null;
  return {};
}
