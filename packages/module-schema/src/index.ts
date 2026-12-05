// Manifest v1 for tavora.module.json (apps/docs/reference/manifest.md). The JSON Schema
// in schema/ describes the same rules for editors; tests keep the two in step.

import { isActionId, isFolderName, isPanelTypeId, isWindowsDeviceName } from "@tavora/sdk/protocol";
import {
  ACCOUNT_ID,
  ACCOUNT_SERVICES,
  ACCOUNT_KEY_PREFIX,
  ACCOUNT_KEY_QUERY,
  ACCOUNT_LINK,
  MAX_ACCOUNT_HOSTS,
  MAX_ACCOUNT_KEEPS,
  MAX_ACCOUNT_LINK,
  MAX_ACCOUNT_NAME,
  MAX_ACCOUNTS,
  accountService,
  isKeyHeader,
  serviceHosts,
  type ModuleAccount,
} from "./account-services.ts";

export interface ModuleViewport {
  /** The smallest size; with `wide`, the smallest while the panel is taller than wide or square. */
  minWidth: number;
  minHeight: number;
  preferredWidth?: number;
  preferredHeight?: number;
  /**
   * The smallest size while the panel is wider than tall, for a module with a second layout for that shape.
   * Needs a `minTavora` newer than LAST_TAVORA_WITHOUT_WIDE_LAYOUT.
   */
  wide?: ModuleMinimum;
}

/** A smallest panel size in CSS pixels. */
export interface ModuleMinimum {
  minWidth: number;
  minHeight: number;
}

/**
 * A named panel type (the decision log, named panels rows of 2026-10-17): one tool a module offers,
 * such as Inventory or Build planner. Users add each type on its own and may open several copies;
 * every type shares the module's saved content and permissions.
 */
export interface ModulePanelType {
  /** Stable identity, never shown. Saved layouts keep it, so renaming `name` changes nothing for users. */
  id: string;
  /** Short name on the panel's tab, such as `Build planner`. */
  name: string;
  /** The page for this type; the module's own `entry` when left out, so one page may serve every type. */
  entry?: string;
  /** The tab icon for this type; the module's own `icon` when left out. */
  icon?: string;
  /** This type's sizes; the module's own `viewport` when left out. */
  viewport?: ModuleViewport;
  /** Panels opened before the module had panel types become this type. At most one type says so; without one, the first type. */
  continues?: boolean;
  /**
   * The user may show this panel in their game: its menu offers Show in game, and the panel appears over the game only
   * while the user holds Tavora's in-game layer open. Needs a `minTavora` newer than LAST_TAVORA_WITHOUT_IN_GAME_PANELS.
   */
  inGame?: boolean;
  /**
   * With the user's yes (asked with the module's other permissions), Tavora runs this panel hidden while one of the
   * module's games runs, so it can keep track of the game (watch a save folder, say) without being open. At most one
   * type per module, only for a module whose `games` names its games, never a built-in module (`tavora.*`), and it
   * needs a `minTavora` newer than LAST_TAVORA_WITHOUT_WITH_GAME_PANELS.
   */
  withGame?: boolean;
}

/**
 * One part of a module's `panelLayout`: a slot for one panel type, or a split whose parts sit side by side (`row`) or
 * stacked (`column`). `size` is the part's share of its split, relative to its siblings (left out: 1). A split holds
 * 2 to MAX_PANEL_TYPES parts and never a split running the same way; splits go at most MAX_PANEL_LAYOUT_DEPTH deep.
 */
export type PanelLayoutNode = PanelLayoutSlot | PanelLayoutSplit;
export interface PanelLayoutSlot {
  panel: string;
  size?: number;
}
export type PanelLayoutSplit = { row: PanelLayoutNode[]; size?: number; column?: never } | { column: PanelLayoutNode[]; size?: number; row?: never };

/** Something a module can do on a key press (manifest `actions`). The user binds the key in Tavora; the module only hears which action fired. */
export interface ModuleAction {
  /** Stable identity, never shown. Saved hotkeys keep it. */
  id: string;
  /** Short name shown next to the key in Tavora, such as `Start/Pause`. */
  name: string;
}

/**
 * One language's texts (manifest `translations`). Each one Tavora finds replaces the plain field when it shows
 * that language; anything left out stays as the plain field says.
 */
export interface ModuleTranslation {
  name?: string;
  description?: string;
  /** Panel type id to the name on its tab. */
  panels?: Record<string, string>;
  /** Action id to the name shown next to its key. */
  actions?: Record<string, string>;
  /** Leaderboard id to the board's name. */
  boards?: Record<string, string>;
  /** Account id to what the module keeps for it (`accounts[].keeps`). */
  accounts?: Record<string, { keeps?: string }>;
}

export interface ModuleManifest {
  $schema?: string;
  id: string;
  name: string;
  description?: string;
  version: string;
  apiVersion: "1";
  /** The oldest Tavora the module works with, such as `0.18.0`. An older Tavora refuses to install or load it, and says why. */
  minTavora?: string;
  entry: string;
  icon?: string;
  /** A JSON file inside the package with the module's patch notes (see validateChangelog), shown to users in Settings > Modules. */
  changelog?: string;
  /** The module's web page, `http` or `https`, shown in the catalog. Tavora opens it like a module link. */
  homepage?: string;
  /** Where users send feedback: an https address or an email address. A click opens the web page or the mail app. */
  support?: string;
  /**
   * A `.md` or `.txt` file inside the package introducing the module, at most MAX_README_BYTES, shown in the catalog.
   * Tavora shows its headings, paragraphs and lists as plain text: no links, pictures or HTML.
   */
  readme?: string;
  /** Up to MAX_SCREENSHOTS pictures inside the package, `.png` or `.webp`, shown in the catalog before installing. */
  screenshots?: string[];
  games: string[];
  /**
   * Whether the module may be added to a personal workspace, which belongs to no game. Only modules for any game
   * (an empty `games`) can be; leave it out for true, and set false for one that only makes sense in a game. Needs a
   * `minTavora` newer than LAST_TAVORA_WITHOUT_PERSONAL_WORKSPACES.
   */
  personalWorkspaces?: boolean;
  viewport: ModuleViewport;
  /** Named panel types. Without them the module has one panel, made from `entry`, `icon` and `viewport`. */
  panels?: ModulePanelType[];
  /**
   * How the module's panel types sit next to each other when `panels.openMany` opens several from one click: a tree of
   * rows and columns with relative sizes, one panel type per slot (see PanelLayoutNode). Tavora lays it out only inside
   * the clicking panel's group. Needs `panels` and a `minTavora` newer than LAST_TAVORA_WITHOUT_PANEL_LAYOUT.
   */
  panelLayout?: PanelLayoutSplit;
  /**
   * For a module without panel types: the user may show its panel in their game, like a type's `inGame`. Needs a
   * `minTavora` newer than LAST_TAVORA_WITHOUT_IN_GAME_PANELS; a module with `panels` sets it per type instead.
   */
  inGame?: boolean;
  /**
   * The page streaming software such as OBS shows as a Browser Source (overlay.copyLink). Tavora serves it on this PC
   * only, with the files next to it, and gives it live data from the module. Game overlays (overlay.showOverGame) show the
   * same page over the user's game and need no connector; the `stream-overlay` connector is only for OBS links, and
   * needs this page. A module with an overlay and no connector needs a `minTavora` newer than
   * LAST_TAVORA_WITHOUT_GAME_OVERLAYS, because older Tavoras refuse that.
   */
  overlay?: string;
  /**
   * The size `overlay` starts at over the user's game, in pixels (the user can still resize it). Needs `overlay` and a
   * `minTavora` newer than LAST_TAVORA_WITHOUT_OVERLAY_SIZE.
   */
  overlaySize?: { width: number; height: number };
  /** What the module can do on a key press (hotkeys.set). Up to MAX_ACTIONS. */
  actions?: ModuleAction[];
  /**
   * The module's name, description, panel and action names in other languages, keyed by a lowercase language code
   * such as `de` or `pt-br` (see translateManifest). Needs a `minTavora` newer than LAST_TAVORA_WITHOUT_TRANSLATIONS,
   * because older Tavoras refuse the field; Tavora's own modules ship with the app and need none.
   */
  translations?: Record<string, ModuleTranslation>;
  /**
   * The module's leaderboards (sdk.leaderboards), up to MAX_LEADERBOARD_BOARDS. Needs the `leaderboards` connector, and
   * a `minTavora` newer than LAST_TAVORA_WITHOUT_LEADERBOARDS because older Tavoras refuse the field.
   */
  leaderboards?: { boards: LeaderboardBoard[] };
  /**
   * Outside services the module signs in to (sdk.accounts), up to MAX_ACCOUNTS: a built-in service of ACCOUNT_SERVICES,
   * or an API key the user types. Tavora keeps the sign-in; the module never sees it. Each service's API hosts (an API
   * key's `hosts`) must be in `permissions.network`. Needs a `minTavora` newer than LAST_TAVORA_WITHOUT_ACCOUNTS.
   */
  accounts?: ModuleAccount[];
  permissions: {
    /**
     * Hosts the module asks to reach through network.fetch, such as `api.example.com`, and programs on this PC as
     * `localhost:<port>` (read only, see isLocalPort). Each needs the user's grant.
     */
    network: string[];
    /** Parts of Tavora that hold a sign-in, which the module asks to use (see CONNECTORS). Each needs the user's grant. */
    connectors?: Connector[];
    /**
     * Connectors of `connectors` that Tavora asks for only when the module first needs one (such as copying an overlay
     * link), not when it is added, so the module works without them. Only ON_REQUEST_CONNECTORS can be asked for this way.
     */
    onRequest?: Connector[];
    /** Lets the page compile WebAssembly (Excalidraw's picture resizing needs it). Only Tavora's own modules may ask for it. */
    webAssembly?: boolean;
    /** Folders on this PC the module asks to read, up to MAX_FOLDERS (see FolderAccess). Each needs the user's grant. */
    folders?: FolderAccess[];
    /**
     * Files the module asks Tavora to organize (rename and move into folders) in folders of `folders` (see
     * OrganizeAccess). Each needs the user's grant, apart from the one to read the folder.
     */
    organize?: OrganizeAccess[];
  };
}

/**
 * One leaderboard a module declares (decided 2026-10-28, the kinds and periods the same day). Every board has a `name`
 * users see (in Tavora's profile, for one), translatable through `translations.boards`. Five kinds, so most games find
 * one that fits; a module uses only the ones it needs:
 *
 * - `streak`: won and lost results, ranked by the best winning streak, then the current one; with `daily`, one result
 *   per calendar day, and a missed day ends the streak.
 * - `score`: one number per result, ranked by each user's best, the highest first (`order` "high", the default) or
 *   the lowest (`order` "low", such as a time).
 * - `total`: one number per result (0 or more), ranked by each user's sum: puzzles solved, points collected.
 * - `average`: one number per result, ranked by each user's mean, highest or lowest by `order`; a user is on the
 *   board after `minGames` results (LEADERBOARD_MIN_GAMES.default without it).
 * - `rate`: won and lost results, ranked by the share of games won; on the board after `minGames` results.
 *
 * `unit` (score, total and average) is the short text Tavora shows after the number, such as "s" or "pts". Every
 * board can be read for each LEADERBOARD_PERIODS period; a module declares a board once.
 */
export type LeaderboardBoard =
  | { id: string; name: string; kind: "streak"; daily?: boolean }
  | { id: string; name: string; kind: "score"; order?: "high" | "low"; unit?: string }
  | { id: string; name: string; kind: "total"; unit?: string }
  | { id: string; name: string; kind: "average"; order?: "high" | "low"; minGames?: number; unit?: string }
  | { id: string; name: string; kind: "rate"; minGames?: number };

export type LeaderboardKind = LeaderboardBoard["kind"];
export const LEADERBOARD_KINDS: readonly LeaderboardKind[] = ["streak", "score", "total", "average", "rate"];
/**
 * The periods every board can be read for: the results of one local day, one week (Monday to Sunday), one calendar
 * month, one year, or all of them. Which period a result lands in goes by its `day`. Streak boards skip `day`.
 */
export const LEADERBOARD_PERIODS = ["day", "week", "month", "year", "all"] as const;
export type LeaderboardPeriod = (typeof LEADERBOARD_PERIODS)[number];
export const isLeaderboardPeriod = (value: unknown): value is LeaderboardPeriod => LEADERBOARD_PERIODS.includes(value as LeaderboardPeriod);
/** How many results an `average` or `rate` board wants before a user is on it: the default, and the most a board may ask. */
export const LEADERBOARD_MIN_GAMES = { default: 10, max: 1000 } as const;

export type ManifestResult =
  | { ok: true; manifest: ModuleManifest }
  | { ok: false; errors: string[] };

// Module and game ids end up in session partitions, origins and file paths,
// so they are restricted to a small, path-safe alphabet.
const MODULE_ID = /^[a-z][a-z0-9]*(\.[a-z0-9][a-z0-9-]*){1,4}$/;
const GAME_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?$/;
const RELEASE_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const MAX_VIEWPORT = 10_000;
const FIELDS = ["$schema", "id", "name", "description", "version", "apiVersion", "minTavora", "entry", "icon", "changelog", "homepage", "support", "readme", "screenshots", "games", "personalWorkspaces", "viewport", "panels", "panelLayout", "inGame", "overlay", "overlaySize", "actions", "translations", "leaderboards", "accounts", "permissions"];
const VIEWPORT_FIELDS = ["minWidth", "minHeight", "preferredWidth", "preferredHeight", "wide"];

/** Most screenshots a manifest may name, and the longest homepage address. */
export const MAX_SCREENSHOTS = 5;
/** The most games a catalog listing can name; Tavora skips a listing with more. */
export const MAX_LISTED_GAMES = 100;
/** The longest version a catalog listing can have; Tavora skips a listing with a longer one. */
export const MAX_LISTED_VERSION = 64;
/**
 * The most digits in one number of a listed version: past 15, older versions of Tavora can compare it as equal
 * to its neighbours (a JavaScript number), so the module could never update past it.
 */
export const MAX_VERSION_DIGITS = 15;

/**
 * Why the catalog can't list this manifest, or null. Checked when a version is published, not in validateManifest: a
 * manifest past these limits still runs where it is already installed, and must keep doing so.
 */
export function catalogListingProblem(manifest: { version: string; games: readonly string[] }): string | null {
  if (manifest.version.length > MAX_LISTED_VERSION) return `Its version is longer than ${MAX_LISTED_VERSION} characters. Use a shorter one.`;
  if (manifest.version.split(/[.+-]/).some((part) => /^\d+$/.test(part) && part.length > MAX_VERSION_DIGITS)) return `Each number in its version can have at most ${MAX_VERSION_DIGITS} digits. Use a shorter one.`;
  if (manifest.games.length > MAX_LISTED_GAMES) return `It names ${manifest.games.length} games. A module in the catalog can name at most ${MAX_LISTED_GAMES}.`;
  return null;
}
/** Largest readme file the catalog takes. */
export const MAX_README_BYTES = 20 * 1024;
/** Largest screenshot file the catalog takes and the app shows. */
export const MAX_SCREENSHOT_BYTES = 1024 * 1024;
/** Widest and tallest screenshot the catalog takes, in pixels. */
export const MAX_SCREENSHOT_PIXELS = 4096;
/**
 * What the catalog can hold in memory while it checks one upload: the zip and every file unpacked, together. A bigger
 * module is refused (413) after it was sent, so tavora-pack and Tavora's Publish screen check it first.
 */
export const UPLOAD_BUDGET_BYTES = 88 * 1024 * 1024;

/**
 * Why the catalog would refuse an upload of this module, before it is sent. The limits of `catalogListingProblem`
 * (without MAX_VERSION_DIGITS, which only the catalog checks), the readme (UTF-8 text of at most MAX_README_BYTES), the
 * screenshots (a PNG or WebP by their own bytes, as named, at most MAX_SCREENSHOT_BYTES and MAX_SCREENSHOT_PIXELS) and UPLOAD_BUDGET_BYTES. The catalog checks more (a PNG's checksums,
 * the virus scan), so null means only that none of these will stop it. `describeUploadProblem` words it in English.
 */
export type CatalogUploadProblem =
  | { kind: "version"; max: number }
  | { kind: "games"; count: number; max: number }
  | { kind: "readme"; file: string }
  | { kind: "screenshot"; file: string }
  | { kind: "too-big"; maxBytes: number };

export function catalogUploadProblem(
  manifest: { version: string; games: readonly string[]; readme?: string | undefined; screenshots?: readonly string[] | undefined },
  files: readonly { name: string; data: Uint8Array }[],
  zipBytes: number,
): CatalogUploadProblem | null {
  if (manifest.version.length > MAX_LISTED_VERSION) return { kind: "version", max: MAX_LISTED_VERSION };
  if (manifest.games.length > MAX_LISTED_GAMES) return { kind: "games", count: manifest.games.length, max: MAX_LISTED_GAMES };
  const file = (name: string) => files.find((item) => item.name === name)?.data;
  if (manifest.readme !== undefined && !isReadmeText(file(manifest.readme))) return { kind: "readme", file: manifest.readme };
  for (const shot of manifest.screenshots ?? []) {
    const data = file(shot);
    if (!data || data.byteLength > MAX_SCREENSHOT_BYTES || pictureKind(data, MAX_SCREENSHOT_PIXELS) !== (shot.endsWith(".webp") ? "webp" : "png")) return { kind: "screenshot", file: shot };
  }
  const unpacked = files.reduce((sum, item) => sum + item.data.byteLength, 0);
  if (zipBytes + unpacked > UPLOAD_BUDGET_BYTES) return { kind: "too-big", maxBytes: UPLOAD_BUDGET_BYTES };
  return null;
}

/** A CatalogUploadProblem in English, as the catalog would say it. */
export function describeUploadProblem(problem: CatalogUploadProblem): string {
  switch (problem.kind) {
    case "version":
      return `Its version is longer than ${problem.max} characters. Use a shorter one.`;
    case "games":
      return `It names ${problem.count} games. A module in the catalog can name at most ${problem.max}.`;
    case "readme":
      return `Its readme ${problem.file} must be UTF-8 text of at most ${MAX_README_BYTES / 1024} KB.`;
    case "screenshot":
      return `Its screenshot ${problem.file} is not a ${problem.file.endsWith(".webp") ? "WebP" : "PNG"} of at most ${MAX_SCREENSHOT_BYTES / 1024 / 1024} MB and ${MAX_SCREENSHOT_PIXELS} px.`;
    case "too-big":
      return `It is too big for the catalog to check: the zip and its files unpacked may take at most ${problem.maxBytes / 1024 / 1024} MB together. Make it smaller.`;
  }
}

/** Whether a readme is UTF-8 of at most MAX_README_BYTES without control characters other than tabs and line breaks. */
function isReadmeText(bytes: Uint8Array | undefined): boolean {
  if (!bytes || bytes.byteLength > MAX_README_BYTES) return false;
  try {
    return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return false;
  }
}

let crcTable: Uint32Array | undefined;
/** The CRC-32 PNG chunks carry (this package runs in the browser too, so not node:zlib's). */
function crc32(bytes: Uint8Array, from: number, to: number): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let at = from; at < to; at++) crc = crcTable[(crc ^ bytes[at]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Whether a PNG is well-formed as the catalog reads it: a first IHDR, every chunk's checksum right, picture data, and an empty IEND at the very end. */
function pngSize(bytes: Uint8Array, view: DataView, fits: (width: number, height: number) => boolean): boolean {
  let at = 8;
  let sawData = false;
  for (let first = true; at + 12 <= bytes.byteLength; first = false) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(bytes[at + 4]!, bytes[at + 5]!, bytes[at + 6]!, bytes[at + 7]!);
    const end = at + 12 + length;
    if (end > bytes.byteLength || view.getUint32(end - 4) !== crc32(bytes, at + 4, end - 4)) return false;
    if (first) {
      if (type !== "IHDR" || length !== 13 || !fits(view.getUint32(at + 8), view.getUint32(at + 12))) return false;
    } else if (type === "IDAT") {
      sawData = true;
    } else if (type === "IEND") {
      return end === bytes.byteLength && length === 0 && sawData;
    }
    at = end;
  }
  return false;
}

/** A picture's kind by its own bytes: a PNG (signature, first IHDR, every checksum, IEND at the end) or a WebP (RIFF size, image chunk), at most `maxPixels` each way. */
function pictureKind(bytes: Uint8Array, maxPixels: number): "png" | "webp" | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  const fits = (width: number, height: number) => width >= 1 && height >= 1 && width <= maxPixels && height <= maxPixels;
  if (bytes.byteLength >= 45 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, at) => bytes[at] === byte)) return pngSize(bytes, view, fits) ? "png" : null;
  if (bytes.byteLength < 20 || text(0, 4) !== "RIFF" || text(8, 12) !== "WEBP" || view.getUint32(4, true) + 8 !== bytes.byteLength) return null;
  const kind = text(12, 16);
  const length = view.getUint32(16, true);
  if (20 + length > bytes.byteLength) return null;
  if (kind === "VP8L" && length >= 5 && bytes[20] === 0x2f) {
    const bits = view.getUint32(21, true);
    return fits((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1) ? "webp" : null;
  }
  if (kind === "VP8 " && length >= 10 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) return fits(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff) ? "webp" : null;
  if (kind === "VP8X" && length >= 10) {
    const uint24 = (at: number) => view.getUint16(at, true) | (bytes[at + 2]! << 16);
    return fits(uint24(24) + 1, uint24(27) + 1) ? "webp" : null;
  }
  return null;
}
export const MAX_HOMEPAGE_LENGTH = 300;
// http or https, a host without a user name or password, and no spaces or control characters.
const HOMEPAGE = /^https?:\/\/[^\s\u0000-\u001f/?#@\\]+(?:[/?#][^\s\u0000-\u001f\\]*)?$/;

/** Longest support link, web address or email address. */
export const MAX_SUPPORT_LENGTH = 300;
const SUPPORT_EMAIL = /^[A-Za-z0-9._+-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

/** Whether a support link is an https address with a host (without a sign-in) or a plain email address, at most MAX_SUPPORT_LENGTH characters. */
export function isSupportLink(value: unknown): value is string {
  if (typeof value !== "string" || characters(value) > MAX_SUPPORT_LENGTH) return false;
  if (SUPPORT_EMAIL.test(value)) return true;
  return value.startsWith("https://") && isHomepage(value);
}

/** Whether a support link is an email address (otherwise it is an https address). */
export function isSupportEmail(value: string): boolean {
  return SUPPORT_EMAIL.test(value);
}

/** Whether a homepage is an address Tavora opens: `http` or `https` with a host, at most MAX_HOMEPAGE_LENGTH characters. */
export function isHomepage(value: unknown): value is string {
  if (typeof value !== "string" || characters(value) > MAX_HOMEPAGE_LENGTH || !HOMEPAGE.test(value)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && url.hostname !== "";
  } catch {
    return false;
  }
}

/** Most panel types one module may offer, and the longest short name a tab shows. */
export const MAX_PANEL_TYPES = 16;
export const MAX_PANEL_NAME = 24;
const PANEL_FIELDS = ["id", "name", "entry", "icon", "viewport", "continues", "inGame", "withGame"];

/** Most hotkey actions one module may declare, and the longest name Tavora shows for one. */
export const MAX_ACTIONS = 16;
export const MAX_ACTION_NAME = 40;

// The id rules of panel types and actions come from the SDK, which Tavora's bridge and the memory host use too.
export { isActionId, isPanelTypeId };

/** A panel type with the module's own entry, icon and viewport filled in where the type has none. */
export interface ResolvedPanelType {
  id: string;
  name: string;
  entry: string;
  icon: string | undefined;
  viewport: ModuleViewport;
  /** The user may show this panel in their game (the type's `inGame`). */
  inGame?: true;
  /** Runs hidden while the module's game runs, once the user allowed it (the type's `withGame`). */
  withGame?: true;
}

/** The module's panel types, resolved; empty for a module with one panel and no types. */
export function panelTypes(manifest: ModuleManifest): ResolvedPanelType[] {
  return (manifest.panels ?? []).map((type) => ({
    id: type.id,
    name: type.name,
    entry: type.entry ?? manifest.entry,
    icon: type.icon ?? manifest.icon,
    viewport: type.viewport ?? manifest.viewport,
    ...(type.inGame === true ? { inGame: true as const } : {}),
    ...(type.withGame === true ? { withGame: true as const } : {}),
  }));
}

/** The panel type that runs hidden while the module's game runs (`withGame`), or null when none does. */
export function withGamePanelType(manifest: Pick<ModuleManifest, "panels">): string | null {
  return manifest.panels?.find((type) => type.withGame === true)?.id ?? null;
}

/** The type a panel opened before the module had types becomes: the one marked `continues`, else the first. Null without types. */
export function continuingPanelType(manifest: ModuleManifest): string | null {
  const panels = manifest.panels ?? [];
  return (panels.find((type) => type.continues) ?? panels[0])?.id ?? null;
}

/** One version in a module's patch notes. */
export interface ChangelogEntry {
  /** The module version, semver as in the manifest. */
  version: string;
  /** YYYY-MM-DD, when the version came out. */
  date?: string;
  /** What users notice, one line each, as plain text. */
  notes: string[];
}

/** Limits of a changelog file: it is read by the host and shown as plain text. */
export const CHANGELOG_LIMITS = { maxBytes: 64 * 1024, maxEntries: 100, maxNotes: 20, maxNoteLength: 500 } as const;

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export type ChangelogResult = { ok: true; entries: ChangelogEntry[] } | { ok: false; errors: string[] };

/**
 * Checks the contents of a changelog file: an array of `{ version, date?, notes }`, newest first, each version once.
 * Notes are plain text: Tavora never reads them as HTML or Markdown.
 */
export function validateChangelog(input: unknown): ChangelogResult {
  if (!Array.isArray(input)) return { ok: false, errors: ["the changelog must be an array of versions, newest first"] };
  const errors: string[] = [];
  if (input.length > CHANGELOG_LIMITS.maxEntries) errors.push(`the changelog may list at most ${CHANGELOG_LIMITS.maxEntries} versions`);
  const seen = new Set<string>();
  input.slice(0, CHANGELOG_LIMITS.maxEntries).forEach((entry: unknown, index) => {
    const at = `changelog[${index}]`;
    if (!isRecord(entry)) return void errors.push(`${at} must be an object`);
    const extra = Object.keys(entry).filter((key) => key !== "version" && key !== "date" && key !== "notes");
    if (extra.length > 0) errors.push(`${at} has unknown fields: ${extra.join(", ")}`);
    if (typeof entry.version !== "string" || !SEMVER.test(entry.version)) errors.push(`${at}.version must be semver, e.g. 1.0.0`);
    else if (seen.has(entry.version)) errors.push(`${at}.version ${entry.version} is listed twice`);
    else seen.add(entry.version);
    if (entry.date !== undefined && (typeof entry.date !== "string" || !DATE.test(entry.date))) errors.push(`${at}.date must be YYYY-MM-DD`);
    const notes = entry.notes;
    if (!Array.isArray(notes) || notes.length === 0 || notes.length > CHANGELOG_LIMITS.maxNotes) {
      errors.push(`${at}.notes must be an array of 1 to ${CHANGELOG_LIMITS.maxNotes} lines`);
    } else if (!notes.every((note) => typeof note === "string" && note.trim() !== "" && note.length <= CHANGELOG_LIMITS.maxNoteLength && !/[\u0000-\u001f]/.test(note))) {
      errors.push(`${at}.notes must be lines of 1 to ${CHANGELOG_LIMITS.maxNoteLength} characters, without line breaks`);
    }
  });
  return errors.length > 0 ? { ok: false, errors } : { ok: true, entries: input as ChangelogEntry[] };
}

/** Every page and icon the manifest names, its panel types' included, each once, and its screenshots: the files a package must hold. */
export function manifestFiles(manifest: ModuleManifest): { entries: string[]; icons: string[]; screenshots: string[] } {
  const entries = new Set([manifest.entry]);
  if (manifest.overlay !== undefined) entries.add(manifest.overlay);
  const icons = new Set(manifest.icon === undefined ? [] : [manifest.icon]);
  for (const type of manifest.panels ?? []) {
    if (type.entry !== undefined) entries.add(type.entry);
    if (type.icon !== undefined) icons.add(type.icon);
  }
  return { entries: [...entries], icons: [...icons], screenshots: [...(manifest.screenshots ?? [])] };
}

/**
 * Whether a module version may be published: plain major.minor.patch, no pre-release like 1.0.0-beta.1.
 * A manifest with a pre-release still loads, so modules installed at one keep working and update.
 */
export function isReleaseVersion(value: unknown): boolean {
  return typeof value === "string" && RELEASE_VERSION.test(value);
}

export function isModuleId(value: unknown): value is string {
  // The id is the module's install folder, so its first part can't be a name Windows keeps for a device (`con.tool`).
  return typeof value === "string" && value.length <= 128 && MODULE_ID.test(value) && !isWindowsDeviceName(value);
}

/**
 * Who owns a module's data (the decision log, publisher row of 2026-10-16):
 * Tavora's own modules, unsigned local ones, or a publisher's signing key,
 * named by the hex fingerprint of the publisher's first key. Owners end up in
 * paths and session partitions, so no dots or other separators.
 */
export const OFFICIAL_OWNER = "official";
export const LOCAL_OWNER = "local";
const KEY_FINGERPRINT = /^[0-9a-f]{32}$/;

export function isOwnerId(value: unknown): value is string {
  return value === OFFICIAL_OWNER || value === LOCAL_OWNER || (typeof value === "string" && KEY_FINGERPRINT.test(value));
}

export function isGameId(value: unknown): value is string {
  return typeof value === "string" && GAME_ID.test(value);
}

/** Whether a module may go into a personal workspace: it is made for any game and did not opt out (`personalWorkspaces`). */
export function allowsPersonalWorkspaces(manifest: Pick<ModuleManifest, "games" | "personalWorkspaces">): boolean {
  return manifest.games.length === 0 && manifest.personalWorkspaces !== false;
}

/**
 * Connectors (glossary): parts of Tavora that reach outside the module's panel and let a granted module use them
 * without seeing what is behind them. `ai-usage` reads the usage of the user's Claude and Codex accounts with their
 * sign-ins; `discord` talks to the Discord app on this PC with Tavora's Discord sign-in (voice channels, who is
 * talking, joining and muting); `stream-overlay` shows the module's `overlay` page in streaming software on this PC;
 * `system-info` reads this PC's hardware and how busy it is (CPU, graphics card, memory, drives); `media` sees what plays
 * on this PC (Spotify, browsers, video players) and can play, pause and skip; `leaderboards` keeps the module's
 * leaderboards (the manifest's `leaderboards`) with the user's Tavora account, once the user agrees to show their name.
 */
export const CONNECTORS = ["ai-usage", "discord", "leaderboards", "media", "stream-overlay", "system-info"] as const;
export type Connector = (typeof CONNECTORS)[number];

/** Connectors a module may have Tavora ask for on first use (permissions.onRequest) instead of when it is added. */
export const ON_REQUEST_CONNECTORS: readonly Connector[] = ["stream-overlay"];

/** The connectors Tavora asks for when the module is added or updated: all it lists, but those it asks for on request. */
export function connectorsAtAdd(permissions: ModuleManifest["permissions"]): Connector[] {
  const later = new Set(permissions.onRequest ?? []);
  return (permissions.connectors ?? []).filter((name) => !later.has(name));
}

export function isConnector(value: unknown): value is Connector {
  return (CONNECTORS as readonly unknown[]).includes(value);
}

/** Most hosts one manifest may ask for. */
export const MAX_NETWORK_HOSTS = 32;
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Last labels that name this PC or a private network, never a public site (RFC 6761, 6762, 8375 and the ones networks use by habit). */
const LOCAL_SUFFIXES = ["localhost", "local", "internal", "arpa", "lan", "localdomain", "home", "corp", "intranet", "private"];

/**
 * A host a module may ask to reach (the decision log, module grants row of 2026-10-16): an exact,
 * lowercase public name such as `api.example.com`. No wildcards, ports, schemes, IP addresses or
 * names of this PC or the local network (`localhost`, `.local`), so a grant always names one site.
 */
export function isNetworkHost(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 253) return false;
  const labels = value.split(".");
  if (labels.length < 2 || !labels.every((label) => HOST_LABEL.test(label))) return false;
  const last = labels.at(-1)!;
  // A top-level label of digits only, or 0x and hex digits, is an IP address (or not a name at all): browsers read
  // `169.254.169.0xfe` and `example.0x1f` as addresses.
  return !/^(?:\d+|0x[0-9a-f]*)$/.test(last) && !LOCAL_SUFFIXES.includes(last);
}

/**
 * Ports on this PC no module may ask for, even with the user's grant: services that hold control over the PC or a
 * sign-in (Docker 2375/2376, Discord's local RPC 6463–6472, browser and Node debuggers 9222/9229) and Tavora's own
 * defaults (stream overlays 47820, Discord sign-in 53682). Tavora also refuses whatever port it listens on at the time.
 */
export const BLOCKED_LOCAL_PORTS: readonly number[] = [2375, 2376, 6463, 6464, 6465, 6466, 6467, 6468, 6469, 6470, 6471, 6472, 9222, 9229, 47820, 53682];
/** The lowest port a module may ask for on this PC; the ports below are the system's own services. */
export const MIN_LOCAL_PORT = 1024;

/**
 * A program on this PC a module may read from, such as a game's local API: exactly `localhost:<port>` with a port from
 * MIN_LOCAL_PORT to 65535, not one of BLOCKED_LOCAL_PORTS. network.fetch reaches it over http or https with GET or
 * HEAD only and no redirects. Needs a `minTavora` newer than LAST_TAVORA_WITHOUT_LOCAL_PORTS.
 */
export function isLocalPort(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = /^localhost:([1-9][0-9]{3,4})$/.exec(value);
  if (!match) return false;
  const port = Number(match[1]);
  return port >= MIN_LOCAL_PORT && port <= 65535 && !BLOCKED_LOCAL_PORTS.includes(port);
}

/** The port of a `localhost:<port>` entry, or null for a public host. */
export function localPortOf(entry: string): number | null {
  return isLocalPort(entry) ? Number(entry.slice("localhost:".length)) : null;
}

/** What `permissions.network` may list: a public host (isNetworkHost) or a program on this PC (isLocalPort). */
export function isNetworkEntry(value: unknown): value is string {
  return isNetworkHost(value) || isLocalPort(value);
}

/**
 * A folder on this PC a module asks to read (permissions.folders): `path` starts at one of FOLDER_ROOTS and names the
 * folders below it with `/`, such as `Documents/StarCraft II`. The module sees only files with the extensions it lists:
 * `read` it may list and read, `names` it may only list (a shortcut holds the full path of the PC, so `lnk` and `url`
 * may only be names). Extensions are lowercase, without the dot. Needs the user's grant and a `minTavora` newer than
 * LAST_TAVORA_WITHOUT_FOLDERS.
 *
 * `files` lists files it may list and read too, for files without an extension, by exact name (`cacheMinimapMask`,
 * isFolderFileName) or by a pattern with `*` (`cacheMinimap*`, isFolderFilePattern), at any depth inside the folder and
 * in any case, as Windows compares names (folderFileMatches). A pattern only matches files without an extension; `*`
 * alone is all of them. An entry needs at least one of the three lists. `files` needs a `minTavora` newer than
 * LAST_TAVORA_WITHOUT_FOLDER_FILES, a path in AppData/Local or AppData/Roaming one newer than
 * LAST_TAVORA_WITHOUT_APPDATA_FOLDERS, one in Steam cloud one newer than LAST_TAVORA_WITHOUT_STEAM_CLOUD_FOLDERS.
 *
 * Whatever the lists say, nothing in a folder that starts with a dot (`.git`) shows, `path` can't go through one, and no
 * file whose name often holds a secret (isSecretFileName) shows.
 *
 * `save` lists where the module may ask Tavora to save whole files (folders.save), as paths inside the folder
 * (isSavePattern), such as `Accounts/*\/Hotkeys/*.SC2Hotkeys`. Tavora shows the user every file and saves only after
 * their yes, each time; it keeps the files it replaces so the user can undo. Each pattern ends in one exact extension
 * that `read` lists too, never one of REFUSED_SAVE_TYPES; Tavora saves it only while its file rules allow that type
 * (FileRules.save). Not in a game's install folder. Needs a `minTavora` newer than LAST_TAVORA_WITHOUT_FOLDER_SAVE.
 */
export interface FolderAccess {
  path: string;
  read?: string[];
  names?: string[];
  files?: string[];
  save?: string[];
}

/**
 * Where a folder in permissions.folders may start: the user's Documents and Saved Games folders, AppData\LocalLow, where
 * most Unity games keep their settings and saves (`AppData/LocalLow/<company>/<game>`, at least LOCALLOW_MIN_DEPTH
 * folders below it), and AppData\Local and AppData\Roaming (`AppData/Roaming/<game>`, at least APPDATA_MIN_DEPTH). Those
 * two hold other programs' sign-ins too, so the folders of APPDATA_REFUSED_FOLDERS are never allowed there, and the user
 * confirms each folder in the system's folder dialog (isConfirmedFolder). `Steam cloud/<app id>` is the folder where Steam
 * keeps one game's cloud saves (`userdata\<account>\<app id>\remote` in Steam's folder): Tavora finds Steam and the
 * account, which no manifest can name, and the user confirms it too. `Game/<game>` is the folder a game is installed
 * in, which can be anywhere on a local drive (GAME_ROOT): Tavora finds it in Windows' list of installed programs or the
 * user chooses it, and the user confirms it too. Never the user's folder itself or a drive.
 */
export const FOLDER_ROOTS = ["Documents", "Saved Games", "AppData/LocalLow", "AppData/Local", "AppData/Roaming", "Steam cloud", "Game"] as const;
export type FolderRoot = (typeof FOLDER_ROOTS)[number];
/** The root of FOLDER_ROOTS for Steam's cloud saves, the only one that isn't a fixed place on the PC. */
export const STEAM_CLOUD_ROOT = "Steam cloud";
/**
 * The root of FOLDER_ROOTS for a game's install folder: `Game/<game>` names exactly one folder, by the game's name as
 * Windows' list of installed programs has it (`Game/StarCraft II`), and its `files` are paths inside it
 * (isInstallFilePath). It isn't a fixed place either.
 */
export const GAME_ROOT = "Game";
/** Steam app ids no module may read the cloud folder of: the Steam client's own settings (7) and screenshots (760). */
export const STEAM_CLOUD_REFUSED_APPS: readonly string[] = ["7", "760"];
/** A Steam app id as a path names it: up to nine digits, no leading zero. */
const STEAM_APP_ID = /^[1-9][0-9]{0,8}$/;
/** How many folders a path below AppData/LocalLow names at least: the company and the game, never a whole company. */
export const LOCALLOW_MIN_DEPTH = 2;
/**
 * Folders right below AppData\LocalLow that no module may read, whatever its manifest says: they belong to Windows,
 * browsers, WebView2 profiles (webviewdata) and runtimes (Java, Flash, drivers), not games. Lowercase; compared without
 * regard to case.
 */
export const LOCALLOW_REFUSED_FOLDERS: readonly string[] = ["microsoft", "sun", "oracle", "adobe", "google", "mozilla", "intel", "nvidia", "amd", "apple", "apple computer", "temp", "webviewdata"];
/** How many folders a path below AppData/Local or AppData/Roaming names at least: the game's own. */
export const APPDATA_MIN_DEPTH = 1;
/**
 * Folders right below AppData\Local and AppData\Roaming that no module may read, whatever its manifest says: the ones
 * of LOCALLOW_REFUSED_FOLDERS and other programs' that keep sign-ins, keys or messages. A list can't name every such
 * program, so the user also confirms each folder there. Lowercase; compared without regard to case.
 */
export const APPDATA_REFUSED_FOLDERS: readonly string[] = [
  ...LOCALLOW_REFUSED_FOLDERS,
  // Windows and installers
  "packages", "programs", "comms", "d3dscache", "crashdumps", "virtualstore", "connecteddevicesplatform",
  // Tavora's own data and updates
  "tavora", "@tavora", "@tavoradesktop-updater", "tavora-updater",
  // browsers and mail
  "bravesoftware", "opera software", "vivaldi", "chromium", "electron", "librewolf", "waterfox", "floorp", "zen", "thunderbird", "yandex",
  // chat
  "discord", "discordcanary", "discordptb", "slack", "signal", "telegram desktop", "whatsapp", "zoom", "element", "keybase", "skype", "viber", "viberpc", "line",
  // passwords, keys and wallets
  "1password", "bitwarden", "keepass", "keepassxc", "lastpass", "dashlane", "nordpass", "proton pass", "enpass", "gnupg", "bitcoin", "ethereum", "electrum", "exodus", "ledger live",
  // developer and transfer tools
  "code", "code - insiders", "vscodium", "cursor", "jetbrains", "npm", "npm-cache", "nuget", "pip", "composer", "github cli", "gcloud", "docker", "docker desktop", "postman", "subversion", "filezilla", "winscp", "teamviewer", "anydesk",
  // launchers, music and streaming
  "steam", "epicgameslauncher", "battle.net", "ubisoft game launcher", "riot games", "electronic arts", "spotify", "obs-studio",
];
/** Most folders one module may ask for, most extensions per list, and most folders below the root a path may name. */
export const MAX_FOLDERS = 4;
export const MAX_FOLDER_EXTENSIONS = 16;
/** Most names and patterns one folder entry may list (`files`), and most `*` in one pattern. */
export const MAX_FOLDER_FILE_NAMES = 16;
export const MAX_FOLDER_FILE_WILDCARDS = 2;
export const MAX_FOLDER_DEPTH = 6;
/** Extensions a module may only see by name: a shortcut's content holds where things are on the PC. */
export const NAME_ONLY_EXTENSIONS: readonly string[] = ["lnk", "url"];
/** Key and certificate files: a module may only see them by name (`names`), never read them, wherever they are. */
export const KEY_EXTENSIONS: readonly string[] = ["pem", "key", "p12", "pfx", "ppk"];
/**
 * The folder right below Documents that is Tavora's own (Documents\Tavora: key files, module zips, every module's saved
 * files). No module may read it or anything below it. Compared without regard to case, like Windows does.
 */
export const TAVORA_DOCUMENTS_FOLDER = "Tavora";
const FOLDER_EXTENSION = /^[a-z0-9]{1,16}$/;
/**
 * The SDK's rules for every name Tavora makes or checks, passed on here: whether Windows keeps a name for a device (CON,
 * NUL, COM1, also `NUL.txt`), and whether a name can be one folder of a path.
 */
export { isFolderName, isWindowsDeviceName };

/**
 * Files no module may see, wherever they are and whatever it lists: where a browser (also one inside a game, whose folder may not
 * look like a profile) keeps its sign-ins and open pages, saved passwords of other programs, and SSH keys. Their
 * databases' side files (`Cookies-journal`, `-wal`, `-shm`) count too, and so do SSH host keys (SSH_HOST_KEY) and every
 * name that starts with a dot (`.env`, `.git-credentials`). Lowercase; compared without regard to case.
 */
export const SECRET_FILE_NAMES: readonly string[] = [
  "cookies", "extension cookies", "safe browsing cookies", "login data", "login data for account", "web data", "account web data", "local state", "current session", "current tabs", "last session", "last tabs",
  "credentials", "_netrc", "id_rsa", "id_dsa", "id_ecdsa", "id_ecdsa_sk", "id_ed25519", "id_ed25519_sk",
  // Firefox and the browsers built on it (Pale Moon, Waterfox, LibreWolf...)
  "cookies.sqlite", "logins.json", "logins-backup.json", "key4.db", "key3.db", "signedinuser.json", "sessionstore.jsonlz4", "recovery.jsonlz4", "recovery.baklz4", "previous.jsonlz4", "webappsstore.sqlite",
];
/** An SSH host key, such as `ssh_host_rsa_key` or `ssh_host_key`, and its public half. */
const SSH_HOST_KEY = /^ssh_host_(?:.+_)?key(?:\.pub)?$/;
/** A browser's open pages as it saves them now, by time (`Session_13370000000000000`, `Tabs_...`), never a short number. */
const BROWSER_SESSION = /^(?:session|tabs)_[0-9]{10,}$/;
/** Firefox's open pages as it keeps them at an update, by build (`upgrade.jsonlz4-20261124093000`). */
const FIREFOX_UPGRADE = /^upgrade\.jsonlz4-[0-9]+$/;
const FOLDER_FILE_NAME = /^[A-Za-z0-9 _.-]{1,64}$/;
const FOLDER_FILE_PATTERN = /^(?! )[A-Za-z0-9 _*-]{1,64}(?<! )$/;

/**
 * Whether a file's own name often holds a secret: one starting with a dot (`.env.local`), one of SECRET_FILE_NAMES (with
 * a database's side files), a browser's open pages (BROWSER_SESSION, FIREFOX_UPGRADE) or an SSH host key. No module may see such a file, by extension, name or pattern.
 */
export function isSecretFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.startsWith(".") || SSH_HOST_KEY.test(lower) || BROWSER_SESSION.test(lower) || FIREFOX_UPGRADE.test(lower) || SECRET_FILE_NAMES.includes(lower.replace(/-(?:journal|wal|shm)$/, ""));
}

/** Whether a name may not be in `files`: one that often holds a secret (isSecretFileName), a shortcut or a key file. */
function isNeverNamed(name: string): boolean {
  if (isSecretFileName(name)) return true;
  const lower = name.toLowerCase();
  const dot = lower.lastIndexOf(".");
  const extension = lower.slice(dot + 1);
  return dot !== -1 && (NAME_ONLY_EXTENSIONS.includes(extension) || KEY_EXTENSIONS.includes(extension));
}

/**
 * One exact file name a folder entry's `files` may list: 1 to 64 letters (A to Z), digits, spaces, `_`, `.` or `-`, a
 * name isFolderName takes (never a path), and none that could hold a secret: no name starting with a dot, no shortcut or
 * key file (NAME_ONLY_EXTENSIONS, KEY_EXTENSIONS) and none of SECRET_FILE_NAMES.
 */
export function isFolderFileName(value: unknown): value is string {
  return typeof value === "string" && FOLDER_FILE_NAME.test(value) && isFolderName(value) && !isNeverNamed(value);
}

/**
 * A pattern a folder entry's `files` may list: like isFolderFileName, with one or two `*` (MAX_FOLDER_FILE_WILDCARDS),
 * not next to each other, each for any run of characters (also none). It has no dot, as it only matches files without an
 * extension. What it may not match (a secret's name) is up to folderFileMatches.
 */
export function isFolderFilePattern(value: unknown): value is string {
  if (typeof value !== "string" || !FOLDER_FILE_PATTERN.test(value)) return false;
  const stars = value.split("*").length - 1;
  return stars >= 1 && stars <= MAX_FOLDER_FILE_WILDCARDS && !value.includes("**");
}

/** Lowercase A to Z only, so no other letter (the Kelvin sign) turns into one of them. */
const asciiLower = (text: string) => text.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());

/**
 * The file types a module may ask Tavora to save (FolderAccess.save), lowercase without the dot: the copy built into
 * Tavora (BUILT_IN_FILE_RULES). The signed file rules from the catalog replace it when newer, never with one of
 * REFUSED_SAVE_TYPES (fileRulesProblem).
 */
export const SAVE_TYPES: readonly string[] = ["sc2hotkeys", "ini", "cfg", "json", "xml", "txt"];
/**
 * The types Tavora 1.0.15 saves, the last one without file rules (LAST_TAVORA_WITHOUT_FILE_RULES): a manifest that saves
 * any other needs a newer `minTavora`, as that Tavora refuses it. Never changes.
 */
export const SAVE_TYPES_BEFORE_RULES: readonly string[] = ["sc2hotkeys", "ini", "cfg", "json", "xml", "txt"];
/**
 * File types no module may ever save, whatever any list says: programs, libraries, scripts, installers, shortcuts and
 * what Windows runs or merges by itself. A hard limit: data from the catalog can never allow one.
 */
export const REFUSED_SAVE_TYPES: readonly string[] = [
  "exe", "dll", "sys", "com", "scr", "pif", "cpl", "ocx", "drv", "efi", "msi", "msix", "msixbundle", "appx", "appxbundle", "msp", "mst", "appref-ms",
  "asi", "so", "dylib", "node", "jar", "class", "xll", "xla", "xlam", "wll", "vsto",
  "bat", "cmd", "ps1", "psm1", "psd1", "ps1xml", "psc1", "vbs", "vbe", "js", "jse", "mjs", "cjs", "wsf", "wsh", "wsc", "hta", "py", "pyw", "pyc", "pyz", "sh", "bash", "rb", "pl", "php", "lua", "ahk",
  "reg", "inf", "lnk", "url", "scf", "library-ms", "searchconnector-ms", "settingcontent-ms", "chm", "hlp", "gadget", "application", "manifest", "msc", "diagcab",
  // what else Windows runs, opens with a program's rights or links by itself, and installer and script containers
  "sct", "vb", "ws", "cab", "msu", "jnlp", "xbap", "appinstaller", "diagcfg", "rdp", "theme", "themepack", "deskthemepack", "website", "ins", "isp",
  // Office files with macros, Access databases, disk images that skip the warning on downloaded files, certificates
  "docm", "dotm", "xlsm", "xltm", "pptm", "potm", "ppsm", "ppam", "ade", "adp", "mde", "accde", "iso", "img", "vhd", "vhdx", "cer", "crt", "der",
  ...KEY_EXTENSIONS,
];
/**
 * Words in a setting's name that mark its value as secret, so Tavora's save dialog shows it as •••• until the user
 * presses Show: a name holding one of SECRET_KEY_WORDS anywhere, or ending in one of SECRET_KEY_ENDINGS, counts (compared
 * lowercase, without spaces, `_`, `-` or `.`). Never a plain `key`, which every key binding has. These always count;
 * the signed file rules from the catalog may add words (FileRules.secretWords, secretEndings), never take one away.
 */
export const SECRET_KEY_WORDS: readonly string[] = ["password", "passwd", "passphrase", "secret", "token", "credential", "cookie", "session", "auth", "apikey", "privatekey", "licensekey", "accesskey", "secretkey", "serialkey", "productkey", "encryptionkey", "masterkey", "signingkey", "cdkey"];
export const SECRET_KEY_ENDINGS: readonly string[] = ["pwd", "pass", "pin"];

/**
 * Whether a setting's name marks its value as secret: SECRET_KEY_WORDS and SECRET_KEY_ENDINGS, and the words the file
 * rules add.
 */
export function isSecretKeyName(name: string, rules?: Pick<FileRules, "secretWords" | "secretEndings">): boolean {
  const plain = asciiLower(name).replace(/[\s_.-]+/g, "");
  if (plain.length === 0 || plain.length > 80) return false;
  const words = rules ? [...SECRET_KEY_WORDS, ...rules.secretWords] : SECRET_KEY_WORDS;
  const endings = rules ? [...SECRET_KEY_ENDINGS, ...rules.secretEndings] : SECRET_KEY_ENDINGS;
  return words.some((word) => plain.includes(word)) || endings.some((ending) => plain.endsWith(ending));
}

/**
 * File types that often hold passwords, tokens or sign-ins next to a game's settings (`ServerPassword=`, an API key in a
 * JSON file, a launcher's `.vdf` or `.config`, an `.env`, a log that wrote one out). A module that reads or saves them
 * (readsSecretFiles) may only reach this PC (reachesOut), so what it reads can't leave it.
 */
export const SECRET_FILE_TYPES: readonly string[] = ["ini", "cfg", "conf", "cnf", "config", "json", "jsonc", "json5", "xml", "yaml", "yml", "toml", "properties", "env", "vdf", "txt", "log"];
/**
 * Connectors that can send what a module gives them off this PC: to Discord, to Tavora's service for the leaderboards,
 * and to a stream overlay page in OBS, which can reach the internet itself and shows what it gets on stream.
 */
export const OUTBOUND_CONNECTORS: readonly Connector[] = ["discord", "leaderboards", "stream-overlay"];

/** Whether a name's types, after any of its dots (`settings.ini.bak` holds an ini), include one of SECRET_FILE_TYPES. */
const namesSecretType = (name: string) => name.split(".").slice(1).some((part) => SECRET_FILE_TYPES.includes(asciiLower(part)));

/**
 * Whether a name of a game's install folder path (isInstallFilePath) can match a file of SECRET_FILE_TYPES. `*` stands for
 * any run of characters, dots too, so only the text after the last `*` is fixed: a type is known only when that text
 * holds a dot (`*.idx`, with `#` a digit), and a name with `*` and no such type (`*ni`, `*.*i`) may end in any.
 */
function installPathMaySecret(item: string): boolean {
  const name = item.split("/").at(-1) ?? "";
  if (name === "**") return true;
  if (!name.includes("*")) return namesSecretType(name);
  const tail = name.slice(name.lastIndexOf("*") + 1);
  if (!tail.includes(".")) return true;
  // A type with a digit placeholder matches digits only, which no type of the list is.
  return namesSecretType(tail);
}

/**
 * Whether a folder entry reads or saves files of SECRET_FILE_TYPES: by `read`, an exact name in `files` (any of its
 * types: `settings.ini.old` counts), a `save` pattern, or a path of a game's install folder that can match one. Seeing
 * only names (`names`) doesn't count.
 */
export function readsSecretFiles(entry: FolderAccess): boolean {
  if ((entry.read ?? []).some((type) => SECRET_FILE_TYPES.includes(type))) return true;
  if ((entry.save ?? []).some((pattern) => SECRET_FILE_TYPES.includes(savePatternType(pattern) ?? ""))) return true;
  if (isGameInstall(entry)) return (entry.files ?? []).some(installPathMaySecret);
  // A pattern in `files` only matches names without a dot (folderFileMatches), so it never names a type.
  return (entry.files ?? []).some((item) => !item.includes("*") && namesSecretType(item));
}

/**
 * What a module's permissions reach beyond this PC: websites in `network` (a `localhost:<port>` is this PC) and the
 * connectors of OUTBOUND_CONNECTORS it lists.
 */
export function reachesOut(permissions: Pick<ModuleManifest["permissions"], "network" | "connectors">): string[] {
  const sites = (permissions.network ?? []).filter((entry) => typeof entry === "string" && !isLocalPort(entry));
  const connectors = (permissions.connectors ?? []).filter((connector) => OUTBOUND_CONNECTORS.includes(connector));
  return [...sites, ...connectors.map((connector) => `the ${connector} connector`)];
}

/** Names no module may ever save, in any folder: Windows reads them by itself. Lowercase. */
export const REFUSED_SAVE_NAMES: readonly string[] = ["desktop.ini", "autorun.inf", "thumbs.db"];
/** Most patterns one folder entry's `save` may list. */
export const MAX_SAVE_PATTERNS = 16;
/** Most folders a `save` pattern goes through before the file. */
export const MAX_SAVE_FOLDER_LEVELS = 8;
/** One folder of a `save` pattern: `*` for any one folder that is there already, or a folder name. */
const isSaveFolder = (name: string) => name === "*" || (isFolderName(name) && !name.includes("*") && !name.startsWith("."));
/** A save pattern's file name: 1 to 64 letters (A to Z), digits, spaces, `_`, `.` or `-` with up to 2 `*`, then `.` and the extension. */
const SAVE_FILE_NAME = /^(?![ .])([A-Za-z0-9 _.*-]{1,64})\.([A-Za-z0-9]{1,16})$/;

/** The file type a `save` pattern saves (lowercase, without the dot), or null when it isn't a pattern (isSavePattern). */
export function savePatternType(pattern: string): string | null {
  const name = pattern.split("/").at(-1) ?? "";
  const match = SAVE_FILE_NAME.exec(name);
  return match ? asciiLower(match[2]!) : null;
}

/**
 * A pattern a folder entry's `save` may list: a path inside the folder joined by `/`, at most MAX_SAVE_FOLDER_LEVELS
 * folders deep. A folder is a name or `*` (any one folder that is there already); the file's name has up to
 * MAX_FOLDER_FILE_WILDCARDS `*`, not next to each other, and ends in one exact extension (`*.SC2Hotkeys`,
 * `Config/GameUserSettings.ini`). Never a name starting with a dot, `**`, or a name Windows reads by itself.
 */
export function isSavePattern(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 400) return false;
  const parts = value.split("/");
  if (parts.length > MAX_SAVE_FOLDER_LEVELS + 1 || !parts.slice(0, -1).every(isSaveFolder)) return false;
  const name = parts.at(-1)!;
  if (!SAVE_FILE_NAME.test(name) || name.includes("**") || name.split("*").length - 1 > MAX_FOLDER_FILE_WILDCARDS) return false;
  const exact = name.replace(/\*/g, "a");
  return isFolderName(exact) && !isNeverNamed(exact) && !REFUSED_SAVE_NAMES.includes(asciiLower(name));
}

/** Whether a name matches a pattern's name with `*` for any run of characters, in any case (A to Z). */
function nameMatches(pattern: string, name: string): boolean {
  const parts = asciiLower(pattern).split("*");
  const lower = asciiLower(name);
  if (parts.length === 1) return parts[0] === lower;
  let at = 0;
  for (const [index, part] of parts.entries()) {
    if (index === 0) {
      if (!lower.startsWith(part)) return false;
      at = part.length;
    } else if (index === parts.length - 1) {
      return lower.length - part.length >= at && lower.endsWith(part);
    } else {
      const found = lower.indexOf(part, at);
      if (found === -1) return false;
      at = found + part.length;
    }
  }
  return false;
}

/**
 * Which `save` pattern of an entry a path inside the folder (`parts`, the names joined by `/`) matches, or null: the
 * same number of names, each folder the pattern's name or any one for `*`, and the file's name by the pattern's, in any
 * case. Never a name starting with a dot, one that could hold a secret, or one of REFUSED_SAVE_NAMES or
 * REFUSED_SAVE_TYPES, whatever the pattern says.
 */
export function saveMatch(save: readonly string[] | undefined, parts: readonly string[]): string | null {
  const name = parts.at(-1);
  if (!name || parts.some((part) => part.startsWith(".") || !isFolderName(part, 255))) return null;
  if (isNeverNamed(name) || REFUSED_SAVE_NAMES.includes(asciiLower(name))) return null;
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || REFUSED_SAVE_TYPES.includes(asciiLower(name.slice(dot + 1)))) return null;
  for (const pattern of save ?? []) {
    if (!isSavePattern(pattern)) continue;
    const want = pattern.split("/");
    if (want.length !== parts.length) continue;
    if (want.every((part, index) => (index < want.length - 1 ? part === "*" || asciiLower(part) === asciiLower(parts[index]!) : nameMatches(part, name)))) return pattern;
  }
  return null;
}

/**
 * Why an entry's `save` list is not one (next to `read`), or null when it is. Any type counts that no hard limit refuses:
 * which ones Tavora saves is up to the file rules where it is installed and used (fileRulesGaps, allowedSavePatterns).
 */
function saveProblem(save: unknown, read: readonly string[]): string | null {
  if (!Array.isArray(save) || save.length === 0 || save.length > MAX_SAVE_PATTERNS) return `save must list 1 to ${MAX_SAVE_PATTERNS} paths inside the folder`;
  if (!save.every(isSavePattern)) {
    return `save must list paths inside the folder joined by /, at most ${MAX_SAVE_FOLDER_LEVELS} folders deep, each a name or * for any one folder, ending in a file name with up to ${MAX_FOLDER_FILE_WILDCARDS} * and one exact extension, such as Config/*.ini; never a name starting with a dot or ${REFUSED_SAVE_NAMES.join(", ")}`;
  }
  if (new Set(save.map((item) => asciiLower(item))).size !== save.length) return "save lists a path twice (case doesn't count)";
  for (const pattern of save) {
    const type = savePatternType(pattern)!;
    if (REFUSED_SAVE_TYPES.includes(type)) return `save can never write .${type} files: no programs, libraries, scripts or shortcuts`;
    if (!read.includes(type)) return `save may only write file types the folder lists in read too (.${type})`;
  }
  return null;
}

/**
 * Whether an entry of `files` matches a file's own name (never a path), in any case. A pattern only matches a name
 * without a dot. Never a name that could hold a secret (isFolderFileName says which), whatever the entry says.
 */
export function folderFileMatches(item: string, name: string): boolean {
  if (!isFolderFilePattern(item)) return isFolderFileName(name) && asciiLower(item) === asciiLower(name);
  if (name.includes(".") || !isFolderName(name, 255) || isNeverNamed(name)) return false;
  const lower = asciiLower(name);
  const parts = asciiLower(item).split("*");
  const [first, last] = [parts[0]!, parts.at(-1)!];
  if (lower.length < first.length + last.length || !lower.startsWith(first) || !lower.endsWith(last)) return false;
  return parts.length < 3 || lower.slice(first.length, lower.length - last.length).includes(parts[1]!);
}

/** Most characters of one path in a game's install folder (isInstallFilePath). */
export const MAX_INSTALL_FILE_PATH = 200;
/** Most folders such a path goes through before the file, as deep as Tavora lists a folder. */
export const MAX_INSTALL_FOLDER_LEVELS = 8;
/** Most `*` in one name of such a path; `#` (one digit) has no limit but the name's length. */
export const MAX_INSTALL_NAME_WILDCARDS = 2;
/**
 * Names starting with a dot that a game's install folder may never offer, even written out exactly: they hold tokens,
 * passwords or what someone typed (`.env`, `.npmrc`, `.git-credentials`...). Lowercase; `.env` also with anything
 * after it (`.env.local`, `.envrc`).
 */
export const SECRET_DOT_NAMES: readonly string[] = [
  ".env", ".vault-token", ".terraformrc", ".npmrc", ".yarnrc", ".yarnrc.yml", ".netrc", ".pgpass", ".git-credentials", ".gitconfig", ".htpasswd", ".dockercfg", ".pypirc", ".s3cfg", ".boto",
  ".bash_history", ".zsh_history", ".python_history", ".node_repl_history", ".psql_history", ".mysql_history", ".lesshst", ".viminfo", ".wget-hsts",
];
const INSTALL_NAME = /^(?! )[A-Za-z0-9 _.#*-]{1,64}$/;

/**
 * Files a pattern in a game's install folder never matches, only a path naming them exactly: kinds that hold keys,
 * passwords, sign-ins or a program's data (a VPN's `.ovpn`, a password safe's `.kdbx`, `accounts.json`). Lowercase.
 */
export const INSTALL_SECRET_EXTENSIONS: readonly string[] = ["ovpn", "kdbx", "kdb", "keychain", "wallet", "gpg", "pgp", "asc", "jks", "keystore", "p7b", "cer", "crt", "der", "token", "cookie", "cookies"];
export const INSTALL_SECRET_NAMES: readonly string[] = ["accounts.json", "tokens.json", "token.json", "auth.json", "auth.txt", "credentials.json", "passwords.txt", "password.txt", "secrets.json", "config.inc.php", "wp-config.php"];

/** Whether a name is one a pattern in a game's install folder never matches (INSTALL_SECRET_EXTENSIONS, INSTALL_SECRET_NAMES). */
function isInstallSecretName(name: string): boolean {
  const lower = asciiLower(name);
  const dot = lower.lastIndexOf(".");
  return INSTALL_SECRET_NAMES.includes(lower) || (dot !== -1 && INSTALL_SECRET_EXTENSIONS.includes(lower.slice(dot + 1)));
}

/** Whether a name starting with a dot is never offered (SECRET_DOT_NAMES), or one of the rest that often hold a secret. */
function isSecretDotName(name: string): boolean {
  const lower = asciiLower(name);
  if (SECRET_DOT_NAMES.includes(lower) || lower.startsWith(".env")) return true;
  return isNeverNamed(lower.slice(1)) || SECRET_FILE_NAMES.includes(lower.slice(1));
}

/**
 * One name of a path in a game's install folder: 1 to 64 letters (A to Z), digits, spaces, `_`, `.`, `-`, `#` (one
 * digit) and up to MAX_INSTALL_NAME_WILDCARDS `*` (any run of characters, not next to each other), a name Windows
 * allows once those are letters. `last`: the file's own name, which may start with a dot when written out exactly
 * (`.build.info`) and isn't one of SECRET_DOT_NAMES; folders on the way never start with one.
 */
function isInstallName(value: string, last: boolean): boolean {
  if (!INSTALL_NAME.test(value) || value.includes("**")) return false;
  if (value.split("*").length - 1 > MAX_INSTALL_NAME_WILDCARDS) return false;
  if (!isFolderName(value.replace(/[*#]/g, "x"))) return false;
  const wild = /[*#]/.test(value);
  if (value.startsWith(".")) return last && !wild && !isSecretDotName(value);
  // A pattern says something of the name (`*.idx`, `data.###`), never just "anything" (`*`, `*.*`).
  if (wild && !/[A-Za-z0-9]/.test(value)) return false;
  if (!last) return true;
  // Nor may it name a kind no pattern may read (a shortcut, a key, a VPN's or password safe's file).
  if (wild) return !isInstallSecretName(value.replace(/[*#]/g, "x")) && !isNeverNamed(value.replace(/[*#]/g, "x"));
  return !isNeverNamed(value);
}

/**
 * A path a `Game/<game>` entry's `files` may list: names inside the install folder joined by `/`, at most
 * MAX_INSTALL_FOLDER_LEVELS folders and then the file (isInstallName), such as `.build.info`, `SC2Data/data/*.idx` or
 * `SC2Data/data/data.###`. A last name `**` stands for every file in every folder below the ones before it
 * (`SC2Data/config/**`), never alone, and those are named exactly, so it never opens the whole folder (a pattern folder, then `**`). A
 * pattern has at least one letter or digit, and never names a kind no pattern may read. At most
 * MAX_INSTALL_FILE_PATH characters. What a pattern may not match is up to installFileMatches.
 */
export function isInstallFilePath(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_INSTALL_FILE_PATH) return false;
  const names = value.split("/");
  if (names.length > MAX_INSTALL_FOLDER_LEVELS + 1) return false;
  const deep = names.at(-1) === "**";
  if (deep && (names.length < 2 || names.slice(0, -1).some((name) => /[*#]/.test(name)))) return false;
  return names.every((name, index) => (name === "**" ? index === names.length - 1 : isInstallName(name, index === names.length - 1)));
}

/** Whether a path in `files` names one file exactly, with no `*`, `#` or `**`. */
export function isExactInstallPath(value: string): boolean {
  return !/[*#]/.test(value);
}

/** Whether one name of a path matches a name of `files` (any case; `*` any run of characters, `#` one digit). */
function installNameMatches(item: string, name: string): boolean {
  if (!/[*#]/.test(item)) return asciiLower(item) === asciiLower(name);
  const pattern = asciiLower(item).replace(/[.+?^${}()|[\]\\-]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/#/g, "[0-9]");
  return new RegExp(`^${pattern}$`).test(asciiLower(name));
}

/**
 * Whether a path of `files` in a game's install folder (isInstallFilePath) matches a file there, by its names inside
 * the folder (`parts`). Never a name that can hold a secret (isNeverNamed), or one starting with a dot unless `files`
 * writes it out exactly and it isn't a secret one (SECRET_DOT_NAMES); never through a folder that starts with a dot.
 */
export function installFileMatches(item: string, parts: readonly string[]): boolean {
  const names = item.split("/");
  const name = parts.at(-1) ?? "";
  const wild = /[*#]/.test(item);
  // A pattern in another program's folder could take in what it keeps for the user: never these, by pattern.
  if (wild && isInstallSecretName(name)) return false;
  if (parts.length === 0 || parts.slice(0, -1).some((part) => part.startsWith("."))) return false;
  const deep = names.at(-1) === "**";
  const fixed = deep ? names.slice(0, -1) : names;
  if (deep ? parts.length <= fixed.length : parts.length !== fixed.length) return false;
  if (!fixed.every((part, index) => installNameMatches(part, parts[index]!))) return false;
  const exact = !deep && !/[*#]/.test(names.at(-1)!);
  if (name.startsWith(".")) return exact && !isSecretDotName(name);
  return !isNeverNamed(name);
}

/**
 * The folders of a game's install folder a listing goes into to find the files `files` names: whether `folders`
 * (names inside the folder) lead toward a path of `files`, so a listing skips the rest of a big install.
 */
export function installFolderLeads(files: readonly string[], folders: readonly string[]): boolean {
  return files.some((item) => {
    const names = item.split("/");
    const deep = names.at(-1) === "**";
    const fixed = names.slice(0, -1);
    if (folders.length > fixed.length) return deep && fixed.every((part, index) => installNameMatches(part, folders[index]!));
    return folders.every((part, index) => installNameMatches(fixed[index]!, part));
  });
}

/**
 * A `permissions.folders` path split into its root of FOLDER_ROOTS (matched exactly, case too) and the folder names
 * below it, or null when it starts at none of them. Only splits; isFolderPath checks the names.
 */
export function splitFolderPath(value: string): { root: FolderRoot; names: string[] } | null {
  const root = FOLDER_ROOTS.find((item) => value.startsWith(`${item}/`));
  return root ? { root, names: value.slice(root.length + 1).split("/") } : null;
}

/**
 * Whether the folders below AppData\LocalLow may be a module's: at least LOCALLOW_MIN_DEPTH of them, and the first not
 * one of LOCALLOW_REFUSED_FOLDERS (in any case).
 */
export function isLocalLowGameFolder(names: readonly string[]): boolean {
  return names.length >= LOCALLOW_MIN_DEPTH && !LOCALLOW_REFUSED_FOLDERS.includes(names[0]!.toLowerCase());
}

/**
 * Whether the folders below AppData\Local or AppData\Roaming may be a module's: at least APPDATA_MIN_DEPTH of them, and
 * the first not one of APPDATA_REFUSED_FOLDERS (in any case).
 */
export function isAppDataGameFolder(names: readonly string[]): boolean {
  return names.length >= APPDATA_MIN_DEPTH && names[0] !== "" && !APPDATA_REFUSED_FOLDERS.includes(names[0]!.toLowerCase());
}

/** Whether a root is AppData\Local or AppData\Roaming, where the folders below it follow isAppDataGameFolder. */
export function isAppDataRoot(root: FolderRoot | undefined): boolean {
  return root === "AppData/Local" || root === "AppData/Roaming";
}

/**
 * Whether the folders below Steam cloud may be a module's: first the game's Steam app id (digits only, never one of
 * STEAM_CLOUD_REFUSED_APPS), then any folders inside its `remote` folder, which the path leaves out.
 */
export function isSteamCloudGameFolder(names: readonly string[]): boolean {
  return names.length >= 1 && STEAM_APP_ID.test(names[0]!) && !STEAM_CLOUD_REFUSED_APPS.includes(names[0]!);
}

/**
 * Whether the user confirms this folder before its grant: one in AppData\Local, AppData\Roaming or Steam's cloud saves
 * (in the system's folder dialog), or a game's install folder (isGameInstall: the one Tavora found, or one they choose).
 * Tavora then reads exactly the folder confirmed, never the manifest's place by itself.
 */
export function isConfirmedFolder(entry: Pick<FolderAccess, "path">): boolean {
  const root = splitFolderPath(entry.path)?.root;
  return isAppDataRoot(root) || root === STEAM_CLOUD_ROOT || root === GAME_ROOT;
}

/** Whether an entry is a game's install folder (`Game/<game>`), whose `files` are paths inside it. */
export function isGameInstall(entry: Pick<FolderAccess, "path">): boolean {
  return splitFolderPath(entry.path)?.root === GAME_ROOT;
}

/**
 * A `permissions.folders` path: a root of FOLDER_ROOTS, then 1 to MAX_FOLDER_DEPTH folder names, joined by `/`. Below
 * AppData/LocalLow, at least LOCALLOW_MIN_DEPTH names, the first not one of LOCALLOW_REFUSED_FOLDERS; below AppData/Local
 * and AppData/Roaming, at least APPDATA_MIN_DEPTH, the first not one of APPDATA_REFUSED_FOLDERS; below Steam cloud, first
 * a Steam app id, not one of STEAM_CLOUD_REFUSED_APPS; below Game, exactly one name, the game's. No name starts with a
 * dot (`.git`, `.config`): such folders hold other programs' settings and sign-ins.
 */
export function isFolderPath(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 400) return false;
  const split = splitFolderPath(value);
  if (!split) return false;
  const { root, names } = split;
  if (root === GAME_ROOT && names.length !== 1) return false;
  if (root === "AppData/LocalLow" && !isLocalLowGameFolder(names)) return false;
  if (isAppDataRoot(root) && !isAppDataGameFolder(names)) return false;
  if (root === STEAM_CLOUD_ROOT && !isSteamCloudGameFolder(names)) return false;
  return names.length >= 1 && names.length <= MAX_FOLDER_DEPTH && names.every((name) => isFolderName(name) && !name.startsWith("."));
}

/**
 * Whether a `permissions.folders` path is Tavora's own folder in Documents (Documents/Tavora, in any case) or below it.
 * The host refuses such a folder at runtime; the manifest may not ask for it either.
 */
export function isTavoraOwnFolder(value: string): boolean {
  const split = splitFolderPath(value);
  return split?.root === "Documents" && split.names[0]!.toLowerCase() === TAVORA_DOCUMENTS_FOLDER.toLowerCase();
}

/** Why a `permissions.folders` entry is not one, or null when it is. */
export function folderAccessProblem(value: unknown): string | null {
  const problem = folderShapeProblem(value);
  if (problem) return problem;
  const entry = value as FolderAccess;
  if (isTavoraOwnFolder(entry.path)) return "path can't be Tavora's own folder (Documents/Tavora) or one below it";
  if ((entry.read ?? []).some((item) => KEY_EXTENSIONS.includes(item))) return `may list key files (${KEY_EXTENSIONS.join(", ")}) only in names, not read`;
  return null;
}

/** What a folder entry must look like, without the rules the host also enforces on every folder (Tavora's own, key files). */
function folderShapeProblem(value: unknown): string | null {
  if (!isRecord(value) || Object.keys(value).some((key) => key !== "path" && key !== "read" && key !== "names" && key !== "files" && key !== "save")) return "must be { path, read, names, files, save }";
  if (typeof value.path === "string" && value.path.startsWith(`${GAME_ROOT}/`)) return installShapeProblem(value);
  // A path that is fine but for its AppData or Steam cloud rule or a dot-folder says so; any other fault gets the general message.
  const low = typeof value.path === "string" && value.path.length <= 400 ? splitFolderPath(value.path) : null;
  if (low?.root === "AppData/LocalLow" && low.names.length <= MAX_FOLDER_DEPTH && low.names.every((name) => isFolderName(name)) && !isLocalLowGameFolder(low.names)) {
    return `path below AppData/LocalLow must name the company and the game folder, such as AppData/LocalLow/Company/Game, and not ${LOCALLOW_REFUSED_FOLDERS.join(", ")}`;
  }
  if (low && isAppDataRoot(low.root) && low.names.every((name) => isFolderName(name)) && !isAppDataGameFolder(low.names)) {
    return `path below ${low.root} must name the game's own folder, such as ${low.root}/Game, never ${low.names[0]}, which belongs to Windows or another program`;
  }
  if (low?.root === STEAM_CLOUD_ROOT && !isSteamCloudGameFolder(low.names)) {
    return `path below ${STEAM_CLOUD_ROOT} must start with the game's Steam app id, such as ${STEAM_CLOUD_ROOT}/892970, never ${STEAM_CLOUD_REFUSED_APPS.join(" or ")}, which are Steam's own`;
  }
  if (low?.names.some((name) => isFolderName(name) && name.startsWith("."))) return "path can't go through a folder that starts with a dot, such as .git";
  if (!isFolderPath(value.path)) return `path must start at ${FOLDER_ROOTS.join(", ")} and name folders below it with /, such as Documents/My Game`;
  for (const key of ["read", "names"] as const) {
    if (value[key] === undefined) continue;
    const list = value[key];
    if (!Array.isArray(list) || list.length === 0 || list.length > MAX_FOLDER_EXTENSIONS || !list.every((item) => typeof item === "string" && FOLDER_EXTENSION.test(item))) {
      return `${key} must list 1 to ${MAX_FOLDER_EXTENSIONS} lowercase extensions without the dot, such as "txt"`;
    }
    if (new Set(list).size !== list.length) return `${key} lists an extension twice`;
  }
  const { files } = value;
  if (files !== undefined) {
    if (!Array.isArray(files) || files.length === 0 || files.length > MAX_FOLDER_FILE_NAMES) return `files must list 1 to ${MAX_FOLDER_FILE_NAMES} file names or patterns`;
    if (files.some((item) => typeof item === "string" && isNeverNamed(item))) {
      return `files can't name a file starting with a dot, shortcuts or key files (${[...NAME_ONLY_EXTENSIONS, ...KEY_EXTENSIONS].join(", ")}), SSH host keys, or ${SECRET_FILE_NAMES.join(", ")}`;
    }
    if (files.some((item) => typeof item === "string" && item.includes("*") && !isFolderFilePattern(item))) {
      return `a pattern in files takes 1 to ${MAX_FOLDER_FILE_WILDCARDS} *, not next to each other, with 1 to 64 letters (A to Z), digits, spaces, _ or - in all; it only matches files without an extension, so it has no dot`;
    }
    if (!files.every((item) => isFolderFileName(item) || isFolderFilePattern(item))) {
      return "files must list exact file names Windows allows, 1 to 64 letters (A to Z), digits, spaces, _, . or - each, without a path, or patterns with *";
    }
    if (new Set(files.map((item) => item.toLowerCase())).size !== files.length) return "files lists a name twice (case doesn't count)";
  }
  const read = (value.read as string[] | undefined) ?? [];
  const names = (value.names as string[] | undefined) ?? [];
  if (read.length + names.length === 0 && files === undefined) return "must list extensions in read or names, or file names or patterns in files";
  if (read.some((item) => names.includes(item))) return "lists an extension in both read and names";
  if (read.some((item) => NAME_ONLY_EXTENSIONS.includes(item))) return `may list ${NAME_ONLY_EXTENSIONS.join(" and ")} only in names`;
  if (value.save !== undefined) return saveProblem(value.save, read);
  return null;
}

/**
 * What a game's install folder entry must look like: `{ path: "Game/<game>", files }`, the game's name as one folder
 * name, and 1 to MAX_FOLDER_FILE_NAMES paths inside the install (isInstallFilePath), at least one of them exact, so
 * Tavora can tell the folder is the game's. No `read` or `names`.
 */
function installShapeProblem(value: Record<string, unknown>): string | null {
  if ("read" in value || "names" in value) return `a ${GAME_ROOT}/ folder lists paths in files only, never read or names`;
  if ("save" in value) return `nothing can be saved in a ${GAME_ROOT}/ folder: it holds the game itself`;
  if (!isFolderPath(value.path)) return `path must be ${GAME_ROOT}/ and the game's name as one folder, such as ${GAME_ROOT}/StarCraft II`;
  const { files } = value;
  if (!Array.isArray(files) || files.length === 0 || files.length > MAX_FOLDER_FILE_NAMES) return `files must list 1 to ${MAX_FOLDER_FILE_NAMES} paths inside the game's folder`;
  if (!files.every(isInstallFilePath)) {
    return `files in a ${GAME_ROOT}/ folder must be paths inside it joined by /, at most ${MAX_INSTALL_FOLDER_LEVELS} folders deep, of letters (A to Z), digits, spaces, _, ., - with # for a digit and up to ${MAX_INSTALL_NAME_WILDCARDS} * per name, ** only last for every file below; only the file's own name may start with a dot, written out, and never a secret one (.env, .npmrc...), a shortcut or a key file`;
  }
  if (new Set(files.map((item) => asciiLower(item))).size !== files.length) return "files lists a path twice (case doesn't count)";
  if (!files.some(isExactInstallPath)) return "files must name at least one file exactly (no *, # or **), so Tavora can tell the folder is the game's";
  return null;
}

export function isFolderAccess(value: unknown): value is FolderAccess {
  return folderAccessProblem(value) === null;
}

/**
 * What the user grants for a folder entry: its path and its lists, sorted. A changed path, extension or file name is a
 * new key, so it asks again. The file names and patterns are a fourth part only when there are any, so the key of an entry without
 * them, and every grant made for one, stays as it was.
 */
export function folderKey(entry: FolderAccess): string {
  const list = (items: string[] | undefined) => [...(items ?? [])].sort().join(",");
  const key = `${entry.path}|${list(entry.read)}|${list(entry.names)}`;
  // What it may save is a fifth part (the fourth empty without files), so a grant to read never covers saving.
  if (entry.save?.length) return `${key}|${list(entry.files)}|${list(entry.save)}`;
  return entry.files?.length ? `${key}|${list(entry.files)}` : key;
}

/** The entry a folderKey stands for, or null when it is not one. */
export function parseFolderKey(key: unknown): FolderAccess | null {
  if (typeof key !== "string") return null;
  const parts = key.split("|");
  if (parts.length < 3 || parts.length > 5) return null;
  const entry: FolderAccess = { path: parts[0]! };
  if (parts[1]) entry.read = parts[1].split(",");
  if (parts[2]) entry.names = parts[2].split(",");
  if (parts[3]) entry.files = parts[3].split(",");
  if (parts[4]) entry.save = parts[4].split(",");
  // Shape only: a grant or catalog entry made before the manifest refused Tavora's folder or key files in read still parses
  // (the host refuses the folder and serves key files by name only).
  return folderShapeProblem(entry) === null && folderKey(entry) === key ? entry : null;
}

/**
 * Files a module asks Tavora to organize (permissions.organize): Tavora renames them and moves them into folders, never
 * the module, and never changes what is in them. `path` is one of the module's permissions.folders, in one of
 * ORGANIZE_ROOTS, and `types` are extensions that it may read there. Which types Tavora organizes, where, is up to the
 * file rules where it is installed and used (OrganizeRule). It needs a grant of its own, apart from the one to read the
 * folder, and a `minTavora` newer than LAST_TAVORA_WITHOUT_ORGANIZE.
 */
export interface OrganizeAccess {
  path: string;
  types: string[];
}

/** The extensions Tavora organizes in the copy built into it (BUILT_IN_FILE_RULES). The signed file rules may change them. */
export const ORGANIZE_TYPES: readonly string[] = ["sc2replay"];
/**
 * The types Tavora 1.0.15 organizes, the last one without file rules: a manifest that organizes any other needs a newer
 * `minTavora`. Never changes.
 */
export const ORGANIZE_TYPES_BEFORE_RULES: readonly string[] = ["sc2replay"];
/**
 * Where files may be organized at all: never in AppData or Steam's cloud saves, whatever a module may read there. A hard
 * limit: a type's rule may name some of these (OrganizeRule.roots), never another.
 */
export const ORGANIZE_ROOTS: readonly FolderRoot[] = ["Documents", "Saved Games"];

/**
 * A type Tavora may ever organize or save: an extension (lowercase, without the dot) no hard limit refuses, never a
 * program, script, shortcut or key file (REFUSED_SAVE_TYPES, NAME_ONLY_EXTENSIONS).
 */
export function isRuleFileType(value: unknown): value is string {
  return typeof value === "string" && FOLDER_EXTENSION.test(value) && !REFUSED_SAVE_TYPES.includes(value) && !NAME_ONLY_EXTENSIONS.includes(value) && !KEY_EXTENSIONS.includes(value);
}

/** What an entry must look like on its own: a folder of ORGANIZE_ROOTS a manifest may name, and types no hard limit refuses. */
function organizeShapeProblem(value: unknown): string | null {
  if (!isRecord(value) || Object.keys(value).some((key) => key !== "path" && key !== "types")) return "must be { path, types }";
  const { path, types } = value;
  const root = typeof path === "string" && isFolderPath(path) && !isTavoraOwnFolder(path) ? splitFolderPath(path)!.root : undefined;
  if (!root || !ORGANIZE_ROOTS.includes(root)) return `path must be one of permissions.folders, in ${ORGANIZE_ROOTS.join(" or ")}`;
  if (!Array.isArray(types) || types.length === 0 || types.length > MAX_FOLDER_EXTENSIONS || !types.every(isRuleFileType)) {
    return `types must list 1 to ${MAX_FOLDER_EXTENSIONS} lowercase extensions without the dot, never programs, scripts, shortcuts or key files`;
  }
  return new Set(types).size === types.length ? null : "types lists a file type twice";
}

/** Why a `permissions.organize` entry is not one, next to the module's `permissions.folders`, or null when it is. */
export function organizeAccessProblem(value: unknown, folders: readonly FolderAccess[]): string | null {
  const problem = organizeShapeProblem(value);
  if (problem) return problem;
  const { path, types } = value as OrganizeAccess;
  const folder = folders.find((entry) => entry.path === path);
  if (!folder) return "path must be one of permissions.folders, written the same way";
  return types.every((type) => folder.read?.includes(type)) ? null : "types may only list extensions that folder has in read";
}

/** What the user grants for an entry: its path and its types, sorted. Never a folderKey, so a grant to read never counts. */
export function organizeKey(entry: OrganizeAccess): string {
  return `${entry.path}|${[...entry.types].sort().join(",")}`;
}

/** The entry an organizeKey stands for, or null when it is not one. */
export function parseOrganizeKey(key: unknown): OrganizeAccess | null {
  if (typeof key !== "string") return null;
  const parts = key.split("|");
  if (parts.length !== 2) return null;
  const entry: OrganizeAccess = { path: parts[0]!, types: parts[1]!.split(",") };
  return organizeShapeProblem(entry) === null && organizeKey(entry) === key ? entry : null;
}

// File rules (decided 2026-12-01, "rules as catalog data"): which file types modules may save and have Tavora organize,
// and which setting names Tavora masks, are data, not code. Tavora's copy is BUILT_IN_FILE_RULES; the catalogue signs
// newer ones offline (the `rules` list in @tavora/pack), which replace it whole. The hard limits stay here, in code, and
// no rules can widen them (fileRulesProblem): no programs, scripts, shortcuts or key files, organizing only in
// ORGANIZE_ROOTS, and Tavora's own secret words always count.

/** One type Tavora organizes: the folders its files live in and never leave (`home`, one in the other), and where (`roots`). */
export interface OrganizeRule {
  type: string;
  home: readonly string[];
  roots: readonly FolderRoot[];
}

/** What modules may save and have Tavora organize, and the setting names Tavora masks on top of its own. */
export interface FileRules {
  /** Goes up with every signed list; the newest of the built-in copy and the signed one counts. */
  sequence: number;
  save: readonly string[];
  organize: readonly OrganizeRule[];
  secretWords: readonly string[];
  secretEndings: readonly string[];
}

/** Most save types, organize types and added secret words or endings the rules may hold, and most folders of a home. */
export const MAX_RULE_TYPES = 200;
export const MAX_RULE_WORDS = 200;
export const MAX_ORGANIZE_HOME = 4;
const SECRET_WORD = /^[a-z0-9]{3,40}$/;
const SECRET_ENDING = /^[a-z0-9]{2,20}$/;
/**
 * Names key binding files are full of (Unreal's ActionMappings too): a secret word that is part of one or holds one,
 * or an ending of one or of its plural, would hide every binding.
 */
const BINDING_NAMES = ["hotkey", "keybinding", "keybind", "binding", "shortcut", "mapping", "actionmapping", "axismapping"];
const isSecretWord = (word: unknown) => typeof word === "string" && SECRET_WORD.test(word) && !BINDING_NAMES.some((name) => name.includes(word) || word.includes(name));
const isSecretEnding = (ending: unknown) => typeof ending === "string" && SECRET_ENDING.test(ending) && !BINDING_NAMES.some((name) => name.endsWith(ending) || `${name}s`.endsWith(ending));

/** The rules built into this Tavora, used until a newer signed list comes (its sequence must be higher or the same). */
export const BUILT_IN_FILE_RULES: FileRules = {
  sequence: 1,
  save: SAVE_TYPES,
  organize: [{ type: "sc2replay", home: ["Replays", "Multiplayer"], roots: ["Documents", "Saved Games"] }],
  secretWords: [],
  secretEndings: [],
};

/** A folder of a type's home: a folder name Windows takes, without `*`, never a dot-folder or one named like a secret. */
const isHomeFolder = (name: unknown): name is string => typeof name === "string" && isFolderName(name, 64) && !name.includes("*") && !name.startsWith(".") && !isSecretFileName(name);

/** Why an organize rule is not one within the hard limits, or null when it is. */
export function organizeRuleProblem(value: unknown): string | null {
  if (!isRecord(value)) return "an organize rule must be { type, home, roots }";
  const { type, home, roots } = value;
  if (!isRuleFileType(type)) return `organize can't name ${String(type)}: a type is a lowercase extension, never a program, script, shortcut or key file`;
  if (!Array.isArray(home) || home.length === 0 || home.length > MAX_ORGANIZE_HOME || !home.every(isHomeFolder)) return `the folder .${type} files stay in must be 1 to ${MAX_ORGANIZE_HOME} folder names`;
  if (!Array.isArray(roots) || roots.length === 0 || new Set(roots).size !== roots.length || !roots.every((root) => (ORGANIZE_ROOTS as readonly unknown[]).includes(root))) {
    return `.${type} files may only be organized in ${ORGANIZE_ROOTS.join(" or ")}`;
  }
  return null;
}

/**
 * Why rules are not within the hard limits, or null when they are: a type a hard limit refuses, a home or root outside
 * them, a word that isn't one, something twice or too many. Rules with any of it are never used, whole.
 */
export function fileRulesProblem(rules: Omit<FileRules, "sequence">): string | null {
  const { save, organize, secretWords, secretEndings } = rules;
  if (!Array.isArray(save) || save.length > MAX_RULE_TYPES) return `save must list at most ${MAX_RULE_TYPES} types`;
  const refused = save.find((type) => !isRuleFileType(type));
  if (refused !== undefined) return `save can't name ${String(refused)}: a type is a lowercase extension, never a program, script, shortcut or key file`;
  if (new Set(save).size !== save.length) return "save names a type twice";
  if (!Array.isArray(organize) || organize.length > MAX_RULE_TYPES) return `organize must list at most ${MAX_RULE_TYPES} types`;
  for (const rule of organize) {
    const problem = organizeRuleProblem(rule);
    if (problem) return problem;
  }
  if (new Set(organize.map((rule) => rule.type)).size !== organize.length) return "organize names a type twice";
  if (!Array.isArray(secretWords) || secretWords.length > MAX_RULE_WORDS || !secretWords.every(isSecretWord)) {
    return `secret words must be at most ${MAX_RULE_WORDS}, each 3 to 40 lowercase letters (A to Z) or digits, never part of ${BINDING_NAMES.join(", ")}, which would hide every key binding`;
  }
  if (!Array.isArray(secretEndings) || secretEndings.length > MAX_RULE_WORDS || !secretEndings.every(isSecretEnding)) {
    return `secret endings must be at most ${MAX_RULE_WORDS}, each 2 to 20 lowercase letters (A to Z) or digits, never the end of ${BINDING_NAMES.join(", ")}`;
  }
  if (new Set(secretWords).size !== secretWords.length || new Set(secretEndings).size !== secretEndings.length) return "a secret word or ending is there twice";
  return null;
}

/** The rule of a type Tavora organizes, or null. */
export function organizeRuleOf(rules: FileRules, type: string): OrganizeRule | null {
  return rules.organize.find((rule) => rule.type === type) ?? null;
}

/** The types of an organize entry the rules allow where it is (its root). */
export function allowedOrganizeTypes(entry: OrganizeAccess, rules: FileRules): string[] {
  const root = splitFolderPath(entry.path)?.root;
  return entry.types.filter((type) => {
    const rule = organizeRuleOf(rules, type);
    return rule !== null && root !== undefined && rule.roots.includes(root);
  });
}

/** The `save` patterns of an entry whose type the rules allow. */
export function allowedSavePatterns(save: readonly string[] | undefined, rules: FileRules): string[] {
  return (save ?? []).filter((pattern) => {
    const type = savePatternType(pattern);
    return type !== null && rules.save.includes(type);
  });
}

/**
 * What a manifest asks that the rules don't allow: each file type it would save or have organized, lowercase, once, in
 * the order it names them. Empty when the rules allow all of it.
 */
export function fileRulesGaps(manifest: Pick<ModuleManifest, "permissions">, rules: FileRules): string[] {
  const gaps = new Set<string>();
  for (const entry of manifest.permissions.folders ?? []) {
    for (const pattern of entry.save ?? []) {
      const type = savePatternType(pattern);
      if (type !== null && !rules.save.includes(type)) gaps.add(type);
    }
  }
  for (const entry of manifest.permissions.organize ?? []) {
    const allowed = allowedOrganizeTypes(entry, rules);
    for (const type of entry.types) if (!allowed.includes(type)) gaps.add(type);
  }
  return [...gaps];
}

/** Most languages one manifest may translate into. */
export const MAX_TRANSLATIONS = 32;
/** The last Tavora that refuses an `overlay` without the `stream-overlay` connector. */
export const LAST_TAVORA_WITHOUT_GAME_OVERLAYS = "0.20.50";
/** The last Tavora that refuses a panel type's `inGame`; a manifest with it needs a newer `minTavora`. */
export const LAST_TAVORA_WITHOUT_IN_GAME_PANELS = "0.21.2";
/** The last Tavora that refuses a module's own top-level `inGame` (the field came in 0.21.5; per panel type it is older). */
export const LAST_TAVORA_WITHOUT_MODULE_IN_GAME = "0.21.4";
/** The last Tavora that refuses a panel type's `withGame`; a manifest with it needs a newer `minTavora`. */
export const LAST_TAVORA_WITHOUT_WITH_GAME_PANELS = "0.24.130";
/** The last Tavora that refuses `translations`; a manifest with them needs a newer `minTavora`. */
export const LAST_TAVORA_WITHOUT_TRANSLATIONS = "0.20.12";
/** The last Tavora that refuses `overlaySize`; a manifest with it needs a newer `minTavora`. */
export const LAST_TAVORA_WITHOUT_OVERLAY_SIZE = "0.21.27";
/** The last Tavora that refuses `personalWorkspaces`; a manifest with it needs a newer `minTavora`. */
export const LAST_TAVORA_WITHOUT_PERSONAL_WORKSPACES = "0.21.42";
/** The last Tavora that refuses `leaderboards` and its connector; a manifest with them needs a newer `minTavora`. */
export const LAST_TAVORA_WITHOUT_LEADERBOARDS = "0.21.91";
/** The last Tavora that refuses `accounts`; a manifest with them needs a newer `minTavora`. */
export const LAST_TAVORA_WITHOUT_ACCOUNTS = "1.0.45";
/** The last Tavora that refuses `viewport.wide`; a manifest with it needs a newer `minTavora`. */
export const LAST_TAVORA_WITHOUT_WIDE_LAYOUT = "0.21.93";
/** The last Tavora that refuses `panelLayout`; a manifest with it needs a newer `minTavora`. */
export const LAST_TAVORA_WITHOUT_PANEL_LAYOUT = "0.23.28";
/** The last Tavora that refuses `localhost:<port>` in `permissions.network`; a manifest with it needs a newer `minTavora`. */
export const LAST_TAVORA_WITHOUT_LOCAL_PORTS = "0.23.111";
/** The last Tavora that refuses `permissions.folders`; a manifest with it needs a newer `minTavora`. */
export const LAST_TAVORA_WITHOUT_FOLDERS = "0.23.112";
/** The last Tavora that refuses AppData/LocalLow in `permissions.folders`; a manifest with it needs a newer `minTavora`. */
export const LAST_TAVORA_WITHOUT_LOCALLOW_FOLDERS = "0.24.43";
/** The last Tavora that refuses `files` in `permissions.folders`; a manifest with it needs a newer `minTavora`. */
export const LAST_TAVORA_WITHOUT_FOLDER_FILES = "1.0.0";
/** The last Tavora that refuses AppData/Local and AppData/Roaming in `permissions.folders`: `files` came with the same one. */
export const LAST_TAVORA_WITHOUT_APPDATA_FOLDERS = LAST_TAVORA_WITHOUT_FOLDER_FILES;
/** The last Tavora that refuses Steam cloud in `permissions.folders`: the same one. */
export const LAST_TAVORA_WITHOUT_STEAM_CLOUD_FOLDERS = LAST_TAVORA_WITHOUT_FOLDER_FILES;
/**
 * The last Tavora without file rules: it saves and organizes only SAVE_TYPES_BEFORE_RULES and ORGANIZE_TYPES_BEFORE_RULES
 * and refuses a manifest with any other, so one that names another needs a newer `minTavora`.
 */
export const LAST_TAVORA_WITHOUT_FILE_RULES = "1.0.15";
/** The last Tavora that refuses `permissions.organize`; a manifest with it needs a newer `minTavora`. */
export const LAST_TAVORA_WITHOUT_ORGANIZE = "1.0.9";
/** The last Tavora that refuses a game's install folder (`Game/<game>`) in `permissions.folders`; a manifest with one needs a newer `minTavora`. */
export const LAST_TAVORA_WITHOUT_GAME_FOLDERS = "1.0.11";
/** The last Tavora that refuses `save` in `permissions.folders`; a manifest with it needs a newer `minTavora`. */
export const LAST_TAVORA_WITHOUT_FOLDER_SAVE = "1.0.12";
/** How many rows and columns a `panelLayout` may hold inside each other (the outer one counts), and the most a part's `size` may be. */
export const MAX_PANEL_LAYOUT_DEPTH = 3;
export const MAX_PANEL_LAYOUT_SIZE = 10_000;
/**
 * The last Tavora whose boards had no `name`. A manifest for it (`minTavora` at most this, such as Sudoku 0.1.0) may
 * leave the names out and loads with each board's id as its name; a newer manifest needs them.
 */
export const LAST_TAVORA_WITHOUT_BOARD_NAMES = "0.21.96";
/** Most leaderboards one module may declare. */
export const MAX_LEADERBOARD_BOARDS = 20;
const LEADERBOARD_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const MAX_LEADERBOARD_ID = 32;
/** A board's name, shown in Tavora's profile next to the module's. */
export const MAX_LEADERBOARD_NAME = 40;
/** A board's unit, shown after the number ("s", "pts"). */
export const MAX_LEADERBOARD_UNIT = 10;

/** A leaderboard id: lowercase letters and digits in words joined by -, starting with a letter, at most 32 characters. */
export function isLeaderboardId(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_LEADERBOARD_ID && LEADERBOARD_ID.test(value);
}
const LANGUAGE_CODE = /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/;

/** Whether a manifest may key a translation by this: a lowercase language code such as `de` or `pt-br`. */
export function isLanguageCode(value: unknown): value is string {
  return typeof value === "string" && LANGUAGE_CODE.test(value);
}
const TRANSLATION_FIELDS = ["name", "description", "panels", "actions", "boards", "accounts"];
// Tavora's own modules ship with the app, so no older Tavora ever loads them.
const OFFICIAL_ID_PREFIX = "tavora.";

/**
 * The translations that apply to `language` (Tavora's language, such as `de` or `pt-br`), the first one first:
 * the one for exactly that code, then the one for its base language (`pt` for `pt-br`).
 */
export function translationsFor<T>(translations: Record<string, T> | undefined, language: string): T[] {
  const code = language.toLowerCase();
  const base = code.split("-")[0]!;
  return [own(translations, code), base === code ? undefined : own(translations, base)].filter((translation): translation is T => translation !== undefined);
}

/** A record's own entry, never one it inherits (`constructor`, `toString`, `__proto__` are not translations or ids). */
function own<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  return record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;
}

/**
 * The manifest with its texts in `language`. For each text Tavora takes the first translation that has it
 * (translationsFor), else the plain field.
 */
export function translateManifest(manifest: ModuleManifest, language: string): ModuleManifest {
  const found = translationsFor(manifest.translations, language);
  if (found.length === 0) return manifest;
  const pick = <T>(text: (translation: ModuleTranslation) => T | undefined, plain: T): T => {
    for (const translation of found) {
      const value = text(translation);
      if (value !== undefined) return value;
    }
    return plain;
  };
  const translated: ModuleManifest = { ...manifest, name: pick((t) => t.name, manifest.name) };
  const description = pick((t) => t.description, manifest.description);
  if (description !== undefined) translated.description = description;
  if (manifest.panels) translated.panels = manifest.panels.map((type) => ({ ...type, name: pick((t) => own(t.panels, type.id), type.name) }));
  if (manifest.actions) translated.actions = manifest.actions.map((action) => ({ ...action, name: pick((t) => own(t.actions, action.id), action.name) }));
  if (manifest.leaderboards) translated.leaderboards = { boards: manifest.leaderboards.boards.map((board) => ({ ...board, name: pick((t) => own(t.boards, board.id), board.name) })) };
  if (manifest.accounts) {
    translated.accounts = manifest.accounts.map((account) => {
      const keeps = pick((t) => own(t.accounts, account.id)?.keeps, account.keeps);
      return keeps === undefined ? account : { ...account, keeps };
    });
  }
  return translated;
}

/** A Tavora release version: major.minor.patch, numbers only. */
const TAVORA_VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

/**
 * Whether this Tavora is older than the module's `minTavora`. Compares major, minor and patch as
 * numbers; anything after the patch number of Tavora's own version (a pre-release) is ignored.
 */
export function needsNewerTavora(manifest: Pick<ModuleManifest, "minTavora">, tavoraVersion: string): boolean {
  if (!manifest.minTavora) return false;
  const parts = (version: string) => version.split(/[-+]/)[0]!.split(".").map((part) => Number(part) || 0);
  const need = parts(manifest.minTavora);
  const have = parts(tavoraVersion);
  for (let i = 0; i < 3; i++) {
    if ((have[i] ?? 0) !== (need[i] ?? 0)) return (have[i] ?? 0) < (need[i] ?? 0);
  }
  return false;
}

function officialId(input: Record<string, unknown>): boolean {
  return typeof input.id === "string" && input.id.startsWith(OFFICIAL_ID_PREFIX);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.trim() !== "" && characters(value) <= maxLength;
}

/** How many characters a text has, an emoji as one: the way JSON Schema's maxLength counts. */
function characters(value: string): number {
  let count = 0;
  for (const _ of value) count++;
  return count;
}

function isDimension(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0 && (value as number) <= MAX_VIEWPORT;
}

// Paths must be plain and relative inside the package: no "..", no absolute paths, no backslashes, no URL schemes,
// and nothing the zip, Windows or Tavora's own page addresses can't carry (% # ? * < > " |, control characters, a
// part ending in a dot or space, a device name such as con).
function isPackagePath(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 256) return false;
  if (value.startsWith("/") || value.includes("\\") || value.includes(":") || /[%#?*<>"|\u0000-\u001f\u007f]/.test(value)) return false;
  return value.split("/").every((part) => part !== "" && part !== "." && part !== ".." && !/[. ]$/.test(part) && !isWindowsDeviceName(part));
}

function checkViewport(viewport: unknown, at: string, errors: string[], wideAllowed: boolean): void {
  if (!isRecord(viewport)) {
    errors.push(`${at} must be an object`);
    return;
  }
  if (!isDimension(viewport.minWidth) || !isDimension(viewport.minHeight)) {
    errors.push(`${at}.minWidth and ${at}.minHeight must be positive integers`);
  }
  for (const key of ["preferredWidth", "preferredHeight"] as const) {
    if (viewport[key] !== undefined && !isDimension(viewport[key])) errors.push(`${at}.${key} must be a positive integer`);
  }
  const unknown = Object.keys(viewport).filter((key) => !VIEWPORT_FIELDS.includes(key));
  if (unknown.length > 0) errors.push(`unknown ${at} fields: ${unknown.join(", ")}`);
  if (viewport.wide === undefined) return;
  const wide = viewport.wide;
  if (!isRecord(wide) || !isDimension(wide.minWidth) || !isDimension(wide.minHeight) || Object.keys(wide).some((key) => key !== "minWidth" && key !== "minHeight")) {
    errors.push(`${at}.wide must be { minWidth, minHeight } in pixels`);
    return;
  }
  // Swapped numbers would leave part of a minimum out of reach: the wide one applies only while width > height.
  if (wide.minWidth <= wide.minHeight) errors.push(`${at}.wide.minWidth must be larger than ${at}.wide.minHeight`);
  if (isDimension(viewport.minWidth) && isDimension(viewport.minHeight) && viewport.minWidth > viewport.minHeight) {
    errors.push(`${at}.minWidth must not be larger than ${at}.minHeight when ${at}.wide is set: it is the minimum while the panel is taller than wide`);
  }
  if (!wideAllowed) errors.push(`${at}.wide needs a minTavora newer than ${LAST_TAVORA_WITHOUT_WIDE_LAYOUT}, because older Tavoras refuse it`);
}

/** What checkPanels needs to know of the rest of the manifest. */
interface PanelChecks {
  inGameAllowed: boolean;
  wideAllowed: boolean;
  withGameAllowed: boolean;
  /** A built-in module (`tavora.*`): it can't run with a game. */
  builtIn: boolean;
  /** `games` names specific games (not empty, which means any game). */
  forGames: boolean;
}

function checkPanels(panels: unknown, errors: string[], { inGameAllowed, wideAllowed, withGameAllowed, builtIn, forGames }: PanelChecks): void {
  if (!Array.isArray(panels) || panels.length === 0 || panels.length > MAX_PANEL_TYPES) {
    errors.push(`panels must be an array of 1 to ${MAX_PANEL_TYPES} panel types`);
    return;
  }
  const ids = new Set<string>();
  let continuing = 0;
  let withGame = 0;
  panels.forEach((type: unknown, index) => {
    const at = `panels[${index}]`;
    if (!isRecord(type)) {
      errors.push(`${at} must be an object`);
      return;
    }
    if (!isPanelTypeId(type.id)) errors.push(`${at}.id must be lowercase letters, digits and -, starting with a letter, at most 32 characters`);
    else if (ids.has(type.id)) errors.push(`panels lists the id ${type.id} twice`);
    else ids.add(type.id);
    if (!isText(type.name, MAX_PANEL_NAME)) errors.push(`${at}.name must be a non-empty string of at most ${MAX_PANEL_NAME} characters`);
    if (type.entry !== undefined) {
      if (!isPackagePath(type.entry)) errors.push(`${at}.entry must be a relative path inside the package`);
      else if (!type.entry.endsWith(".html")) errors.push(`${at}.entry must be an .html file`);
    }
    if (type.icon !== undefined) {
      if (!isPackagePath(type.icon)) errors.push(`${at}.icon must be a relative path inside the package`);
      else if (!/\.(png|webp)$/.test(type.icon)) errors.push(`${at}.icon must be a .png or .webp file`);
    }
    if (type.viewport !== undefined) checkViewport(type.viewport, `${at}.viewport`, errors, wideAllowed);
    if (type.continues !== undefined && typeof type.continues !== "boolean") errors.push(`${at}.continues must be true or false`);
    if (type.continues === true) continuing++;
    if (type.inGame !== undefined && typeof type.inGame !== "boolean") errors.push(`${at}.inGame must be true or false`);
    else if (type.inGame === true && !inGameAllowed) errors.push(`${at}.inGame needs a minTavora newer than ${LAST_TAVORA_WITHOUT_IN_GAME_PANELS}, because older Tavoras refuse it`);
    if (type.withGame !== undefined && typeof type.withGame !== "boolean") errors.push(`${at}.withGame must be true or false`);
    else if (type.withGame === true) {
      withGame++;
      if (builtIn) errors.push(`${at}.withGame is not for Tavora's built-in modules`);
      else if (!forGames) errors.push(`${at}.withGame needs games to name the module's games: it runs while one of them runs`);
      if (!withGameAllowed) errors.push(`${at}.withGame needs a minTavora newer than ${LAST_TAVORA_WITHOUT_WITH_GAME_PANELS}, because older Tavoras refuse it`);
    }
    const unknown = Object.keys(type).filter((key) => !PANEL_FIELDS.includes(key));
    if (unknown.length > 0) errors.push(`unknown ${at} fields: ${unknown.join(", ")}`);
  });
  if (continuing > 1) errors.push("only one panel type may set continues");
  if (withGame > 1) errors.push("only one panel type may set withGame");
}

/** Checks `panelLayout` against the module's panel types (`types`: their ids, null without `panels`). */
function checkPanelLayout(layout: unknown, types: ReadonlySet<string> | null, allowed: boolean, errors: string[]): void {
  if (!allowed) errors.push(`panelLayout needs a minTavora newer than ${LAST_TAVORA_WITHOUT_PANEL_LAYOUT}, because older Tavoras refuse it`);
  if (types === null) return void errors.push("panelLayout needs panels: it places the module's panel types");
  const seen = new Set<string>();
  const node = (value: unknown, at: string, depth: number, outer: "row" | "column" | null): void => {
    if (!isRecord(value)) return void errors.push(`${at} must be an object`);
    if (value.size !== undefined) {
      if (outer === null) errors.push(`${at}.size is only for the parts of a row or column`);
      else if (typeof value.size !== "number" || !Number.isFinite(value.size) || value.size <= 0 || value.size > MAX_PANEL_LAYOUT_SIZE) {
        errors.push(`${at}.size must be a number above 0 and at most ${MAX_PANEL_LAYOUT_SIZE}`);
      }
    }
    const kinds = (["panel", "row", "column"] as const).filter((key) => value[key] !== undefined);
    const unknown = Object.keys(value).filter((key) => key !== "size" && key !== "panel" && key !== "row" && key !== "column");
    if (unknown.length > 0) errors.push(`unknown ${at} fields: ${unknown.join(", ")}`);
    if (kinds.length !== 1) return void errors.push(`${at} must have one of panel, row or column`);
    const kind = kinds[0]!;
    if (kind === "panel") {
      if (outer === null) return void errors.push(`${at} must be a row or a column`);
      const panel = value.panel;
      if (typeof panel !== "string" || !types.has(panel)) return void errors.push(`${at}.panel must be the id of one of the module's panels`);
      if (seen.has(panel)) return void errors.push(`panelLayout places ${panel} twice`);
      seen.add(panel);
      return;
    }
    if (kind === outer) errors.push(`${at} is a ${kind} inside a ${kind}; put its parts in the outer one`);
    if (depth > MAX_PANEL_LAYOUT_DEPTH) return void errors.push(`panelLayout may hold at most ${MAX_PANEL_LAYOUT_DEPTH} rows and columns inside each other`);
    const parts = value[kind];
    if (!Array.isArray(parts) || parts.length < 2 || parts.length > MAX_PANEL_TYPES) return void errors.push(`${at}.${kind} must be an array of 2 to ${MAX_PANEL_TYPES} parts`);
    parts.forEach((part: unknown, index) => node(part, `${at}.${kind}[${index}]`, depth + 1, kind));
  };
  node(layout, "panelLayout", 1, null);
}

function checkActions(actions: unknown, errors: string[]): void {
  if (!Array.isArray(actions) || actions.length === 0 || actions.length > MAX_ACTIONS) {
    errors.push(`actions must be an array of 1 to ${MAX_ACTIONS} actions`);
    return;
  }
  const ids = new Set<string>();
  actions.forEach((action: unknown, index) => {
    const at = `actions[${index}]`;
    if (!isRecord(action)) return void errors.push(`${at} must be an object`);
    if (!isActionId(action.id)) errors.push(`${at}.id must be lowercase letters, digits and -, starting with a letter, at most 32 characters`);
    else if (ids.has(action.id)) errors.push(`actions lists the id ${action.id} twice`);
    else ids.add(action.id);
    if (!isText(action.name, MAX_ACTION_NAME) || /[\u0000-\u001f]/.test(action.name)) errors.push(`${at}.name must be a non-empty string of at most ${MAX_ACTION_NAME} characters on one line`);
    const unknown = Object.keys(action).filter((key) => key !== "id" && key !== "name");
    if (unknown.length > 0) errors.push(`unknown ${at} fields: ${unknown.join(", ")}`);
  });
}

/** The manifest with every board named: an older manifest's boards without a name go by their id. */
function withBoardNames(input: Record<string, unknown>): Record<string, unknown> {
  const leaderboards = isRecord(input.leaderboards) ? input.leaderboards : null;
  const boards = leaderboards && Array.isArray(leaderboards.boards) ? (leaderboards.boards as Record<string, unknown>[]) : null;
  if (!boards || boards.every((board) => board.name !== undefined)) return input;
  return { ...input, leaderboards: { ...leaderboards, boards: boards.map((board) => (board.name === undefined ? { ...board, name: board.id } : board)) } };
}

function checkLeaderboards(input: Record<string, unknown>, errors: string[]): void {
  const leaderboards = input.leaderboards;
  const boards: unknown = isRecord(leaderboards) ? leaderboards.boards : undefined;
  if (!isRecord(leaderboards) || !Array.isArray(boards) || boards.length === 0 || boards.length > MAX_LEADERBOARD_BOARDS) {
    return void errors.push(`leaderboards must be { boards } with 1 to ${MAX_LEADERBOARD_BOARDS} boards`);
  }
  const unknown = Object.keys(leaderboards).filter((key) => key !== "boards");
  if (unknown.length > 0) errors.push(`unknown leaderboards fields: ${unknown.join(", ")}`);
  const ids = new Set<string>();
  const namesNeeded = officialId(input) || needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_BOARD_NAMES);
  const newer = new Set<string>();
  boards.forEach((board: unknown, index) => {
    const at = `leaderboards.boards[${index}]`;
    if (!isRecord(board)) return void errors.push(`${at} must be an object`);
    if (!isLeaderboardId(board.id)) errors.push(`${at}.id must be lowercase letters and digits joined by -, starting with a letter, at most ${MAX_LEADERBOARD_ID} characters`);
    else if (ids.has(board.id)) errors.push(`leaderboards lists the board ${board.id} twice`);
    else ids.add(board.id);
    // An older manifest may leave the names out; the id stands in (see LAST_TAVORA_WITHOUT_BOARD_NAMES).
    const named = board.name !== undefined || namesNeeded;
    if (named && (!isText(board.name, MAX_LEADERBOARD_NAME) || /[\u0000-\u001f]/.test(board.name))) errors.push(`${at}.name must be a non-empty string of at most ${MAX_LEADERBOARD_NAME} characters on one line`);
    const kind = LEADERBOARD_KINDS.includes(board.kind as LeaderboardKind) ? (board.kind as LeaderboardKind) : null;
    // What the first leaderboards didn't know, so Tavoras up to LAST_TAVORA_WITHOUT_BOARD_NAMES refuse it.
    for (const field of ["name", "unit", "minGames"]) if (board[field] !== undefined) newer.add(field);
    if (kind === "total" || kind === "average" || kind === "rate") newer.add(`kind "${kind}"`);
    if (kind === null) errors.push(`${at}.kind must be one of ${LEADERBOARD_KINDS.map((name) => `"${name}"`).join(", ")}`);
    const fields = ["id", "name", "kind"];
    if (kind === "streak") {
      fields.push("daily");
      if (board.daily !== undefined && typeof board.daily !== "boolean") errors.push(`${at}.daily must be true or false`);
    }
    if (kind === "score" || kind === "average") {
      fields.push("order");
      if (board.order !== undefined && board.order !== "high" && board.order !== "low") errors.push(`${at}.order must be "high" or "low"`);
    }
    if (kind === "average" || kind === "rate") {
      fields.push("minGames");
      if (board.minGames !== undefined && (!Number.isInteger(board.minGames) || (board.minGames as number) < 1 || (board.minGames as number) > LEADERBOARD_MIN_GAMES.max)) {
        errors.push(`${at}.minGames must be a whole number from 1 to ${LEADERBOARD_MIN_GAMES.max}`);
      }
    }
    if (kind === "score" || kind === "total" || kind === "average") {
      fields.push("unit");
      if (board.unit !== undefined && (!isText(board.unit, MAX_LEADERBOARD_UNIT) || /[\u0000-\u001f]/.test(board.unit))) errors.push(`${at}.unit must be a non-empty string of at most ${MAX_LEADERBOARD_UNIT} characters on one line`);
    }
    const extra = Object.keys(board).filter((key) => !fields.includes(key));
    if (kind !== null && extra.length > 0) errors.push(`unknown ${at} fields: ${extra.join(", ")}`);
  });
  if (!officialId(input) && !needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_LEADERBOARDS)) {
    errors.push(`leaderboards need a minTavora newer than ${LAST_TAVORA_WITHOUT_LEADERBOARDS}, because older Tavoras refuse them`);
  }
  if (!namesNeeded && newer.size > 0) {
    errors.push(`leaderboards with ${[...newer].join(", ")} need a minTavora newer than ${LAST_TAVORA_WITHOUT_BOARD_NAMES}, because older Tavoras refuse them`);
  }
}

/** Text on one line: no line breaks or other control characters. */
function isLine(value: unknown, maxLength: number): value is string {
  return isText(value, maxLength) && !/[\u0000-\u001f]/.test(value);
}

/** The hosts `permissions.network` lists, or none when it isn't a list. */
function networkOf(input: Record<string, unknown>): unknown[] {
  return isRecord(input.permissions) && Array.isArray(input.permissions.network) ? input.permissions.network : [];
}

function checkAccounts(input: Record<string, unknown>, errors: string[]): void {
  const accounts = input.accounts;
  if (!Array.isArray(accounts) || accounts.length === 0 || accounts.length > MAX_ACCOUNTS) return void errors.push(`accounts must list 1 to ${MAX_ACCOUNTS} accounts`);
  const network = new Set(networkOf(input));
  const ids = new Set<string>();
  accounts.forEach((account: unknown, index) => {
    const at = `accounts[${index}]`;
    if (!isRecord(account)) return void errors.push(`${at} must be an object`);
    if (typeof account.id !== "string" || !ACCOUNT_ID.test(account.id)) errors.push(`${at}.id must be lowercase letters, digits and -, starting with a letter, at most 32 characters`);
    else if (ids.has(account.id)) errors.push(`accounts lists the id ${account.id} twice`);
    else ids.add(account.id);
    if (account.keeps !== undefined && !isLine(account.keeps, MAX_ACCOUNT_KEEPS)) errors.push(`${at}.keeps must be a non-empty string of at most ${MAX_ACCOUNT_KEEPS} characters on one line`);
    const fields = ["id", "keeps"];
    if (account.kind === undefined) {
      fields.push("service", "clientId", "scopes");
      const service = accountService(account.service);
      if (!service) return void errors.push(`${at}.service must be a service Tavora knows: ${Object.keys(ACCOUNT_SERVICES).join(", ")}`);
      if (typeof account.clientId !== "string" || !service.clientId.test(account.clientId)) errors.push(`${at}.clientId must be your app's client id at ${service.name}`);
      const scopes = account.scopes;
      if (!Array.isArray(scopes) || scopes.length === 0 || scopes.length > Object.keys(service.scopes).length) errors.push(`${at}.scopes must list 1 to ${Object.keys(service.scopes).length} permissions`);
      else if (new Set(scopes).size !== scopes.length) errors.push(`${at}.scopes lists a permission twice`);
      else {
        const unknown = scopes.filter((scope) => typeof scope !== "string" || !Object.hasOwn(service.scopes, scope));
        if (unknown.length > 0) errors.push(`${at}.scopes names permissions Tavora has no words for: ${unknown.slice(0, 3).map(String).join(", ")}`);
      }
      const missing = service.apiHosts.filter((host) => !network.has(host));
      if (missing.length > 0) errors.push(`${at} needs ${missing.join(", ")} in permissions.network`);
    } else if (account.kind === "api-key") {
      fields.push("kind", "name", "hosts", "key", "getKey");
      if (!isLine(account.name, MAX_ACCOUNT_NAME)) errors.push(`${at}.name must be a non-empty string of at most ${MAX_ACCOUNT_NAME} characters on one line`);
      const hosts = account.hosts;
      if (!Array.isArray(hosts) || hosts.length === 0 || hosts.length > MAX_ACCOUNT_HOSTS || !hosts.every(isNetworkHost)) {
        errors.push(`${at}.hosts must list 1 to ${MAX_ACCOUNT_HOSTS} public host names such as api.example.com`);
      } else if (new Set(hosts).size !== hosts.length) errors.push(`${at}.hosts lists a host twice`);
      else {
        const owned = hosts.filter((host) => serviceHosts().has(host));
        const missing = hosts.filter((host) => !network.has(host));
        // A key for a known service would let the module ask for permissions Tavora never words (Q2).
        if (owned.length > 0) errors.push(`${at}.hosts may not name ${owned.join(", ")}: use the service Tavora knows instead`);
        else if (missing.length > 0) errors.push(`${at} needs ${missing.join(", ")} in permissions.network`);
      }
      const key = account.key;
      const header = isRecord(key) && key.query === undefined && isKeyHeader(key.header) && (key.prefix === undefined || (typeof key.prefix === "string" && ACCOUNT_KEY_PREFIX.test(key.prefix))) && Object.keys(key).every((field) => field === "header" || field === "prefix");
      const query = isRecord(key) && typeof key.query === "string" && ACCOUNT_KEY_QUERY.test(key.query) && Object.keys(key).length === 1;
      if (!header && !query) errors.push(`${at}.key must be { header, prefix? } with a plain header name Tavora doesn't set itself, or { query } with a plain parameter name`);
      if (account.getKey !== undefined && !(isText(account.getKey, MAX_ACCOUNT_LINK) && ACCOUNT_LINK.test(account.getKey))) errors.push(`${at}.getKey must be an https address of at most ${MAX_ACCOUNT_LINK} characters`);
    } else return void errors.push(`${at}.kind must be "api-key", or left out for a service Tavora knows`);
    const extra = Object.keys(account).filter((key) => !fields.includes(key));
    if (extra.length > 0) errors.push(`unknown ${at} fields: ${extra.join(", ")}`);
  });
  if (!officialId(input) && !needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_ACCOUNTS)) {
    errors.push(`accounts need a minTavora newer than ${LAST_TAVORA_WITHOUT_ACCOUNTS}, because older Tavoras refuse them`);
  }
}

function checkTranslations(input: Record<string, unknown>, errors: string[]): void {
  const translations = input.translations;
  if (!isRecord(translations) || Object.keys(translations).length === 0 || Object.keys(translations).length > MAX_TRANSLATIONS) {
    errors.push(`translations must be an object of 1 to ${MAX_TRANSLATIONS} languages`);
    return;
  }
  const idsOf = (list: unknown) => new Set(Array.isArray(list) ? list.filter(isRecord).map((item) => item.id) : []);
  const panelIds = idsOf(input.panels);
  const actionIds = idsOf(input.actions);
  const boardIds = idsOf(isRecord(input.leaderboards) ? input.leaderboards.boards : undefined);
  const accountIds = idsOf(input.accounts);
  for (const [code, translation] of Object.entries(translations)) {
    const at = `translations.${code}`;
    if (!isLanguageCode(code)) errors.push(`translations must be keyed by lowercase language codes such as de or pt-br, not ${code}`);
    if (!isRecord(translation)) {
      errors.push(`${at} must be an object`);
      continue;
    }
    if (translation.name !== undefined && !isText(translation.name, 80)) errors.push(`${at}.name must be a non-empty string of at most 80 characters`);
    if (translation.description !== undefined && !isText(translation.description, 300)) errors.push(`${at}.description must be a non-empty string of at most 300 characters`);
    const names = (field: "panels" | "actions" | "boards", ids: Set<unknown>, max: number) => {
      const map = translation[field];
      if (map === undefined) return;
      if (!isRecord(map)) return void errors.push(`${at}.${field} must be an object of ${field === "panels" ? "panel type" : field === "actions" ? "action" : "leaderboard"} ids to names`);
      for (const [id, name] of Object.entries(map)) {
        if (!ids.has(id)) errors.push(`${at}.${field} names ${id}, which ${field} does not list`);
        if (!isText(name, max) || /[\u0000-\u001f]/.test(name)) errors.push(`${at}.${field}.${id} must be a non-empty string of at most ${max} characters on one line`);
      }
    };
    names("panels", panelIds, MAX_PANEL_NAME);
    names("actions", actionIds, MAX_ACTION_NAME);
    names("boards", boardIds, MAX_LEADERBOARD_NAME);
    if (translation.accounts !== undefined) {
      const accounts = translation.accounts;
      if (!isRecord(accounts)) errors.push(`${at}.accounts must be an object of account ids to { keeps }`);
      else {
        for (const [id, texts] of Object.entries(accounts)) {
          if (!accountIds.has(id)) errors.push(`${at}.accounts names ${id}, which accounts does not list`);
          if (!isRecord(texts) || Object.keys(texts).some((key) => key !== "keeps")) errors.push(`${at}.accounts.${id} must be { keeps }`);
          else if (texts.keeps !== undefined && !isLine(texts.keeps, MAX_ACCOUNT_KEEPS)) errors.push(`${at}.accounts.${id}.keeps must be a non-empty string of at most ${MAX_ACCOUNT_KEEPS} characters on one line`);
        }
      }
    }
    if (translation.boards !== undefined && !officialId(input) && !needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_BOARD_NAMES)) {
      errors.push(`${at}.boards needs a minTavora newer than ${LAST_TAVORA_WITHOUT_BOARD_NAMES}, because older Tavoras refuse it`);
    }
    const unknown = Object.keys(translation).filter((key) => !TRANSLATION_FIELDS.includes(key));
    if (unknown.length > 0) errors.push(`unknown ${at} fields: ${unknown.join(", ")}`);
  }
  const official = typeof input.id === "string" && input.id.startsWith(OFFICIAL_ID_PREFIX);
  const minTavora = typeof input.minTavora === "string" ? { minTavora: input.minTavora } : {};
  if (!official && !needsNewerTavora(minTavora, LAST_TAVORA_WITHOUT_TRANSLATIONS)) {
    errors.push(`translations need a minTavora newer than ${LAST_TAVORA_WITHOUT_TRANSLATIONS}, because older Tavoras refuse them`);
  }
}

export function validateManifest(input: unknown): ManifestResult {
  const errors: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ["manifest must be a JSON object"] };

  if (!isModuleId(input.id)) errors.push("id must look like publisher.module-name (lowercase, dot-separated)");
  if (input.$schema !== undefined && typeof input.$schema !== "string") errors.push("$schema must be a string");
  if (!isText(input.name, 80)) errors.push("name must be a non-empty string of at most 80 characters");
  if (input.description !== undefined && !isText(input.description, 300)) {
    errors.push("description must be a non-empty string of at most 300 characters");
  }
  if (typeof input.version !== "string" || !SEMVER.test(input.version)) errors.push("version must be semver, e.g. 1.0.0");
  if (input.apiVersion !== "1") errors.push('apiVersion must be "1"');
  if (input.minTavora !== undefined && (typeof input.minTavora !== "string" || !TAVORA_VERSION.test(input.minTavora))) errors.push("minTavora must be a Tavora version such as 0.18.0");
  if (!isPackagePath(input.entry)) errors.push("entry must be a relative path inside the package");
  else if (!input.entry.endsWith(".html")) errors.push("entry must be an .html file");
  if (input.icon !== undefined) {
    if (!isPackagePath(input.icon)) errors.push("icon must be a relative path inside the package");
    else if (!/\.(png|webp)$/.test(input.icon)) errors.push("icon must be a .png or .webp file");
  }

  if (input.changelog !== undefined) {
    if (!isPackagePath(input.changelog)) errors.push("changelog must be a relative path inside the package");
    else if (!input.changelog.endsWith(".json")) errors.push("changelog must be a .json file");
  }

  if (input.homepage !== undefined && !isHomepage(input.homepage)) {
    errors.push(`homepage must be an http or https address of at most ${MAX_HOMEPAGE_LENGTH} characters`);
  }
  if (input.support !== undefined && !isSupportLink(input.support)) {
    errors.push(`support must be an https address or an email address of at most ${MAX_SUPPORT_LENGTH} characters`);
  }
  if (input.readme !== undefined) {
    if (!isPackagePath(input.readme)) errors.push("readme must be a relative path inside the package");
    else if (!/\.(md|txt)$/.test(input.readme)) errors.push("readme must be a .md or .txt file");
  }
  if (input.screenshots !== undefined) {
    const shots = input.screenshots;
    if (!Array.isArray(shots) || shots.length === 0 || shots.length > MAX_SCREENSHOTS) errors.push(`screenshots must be an array of 1 to ${MAX_SCREENSHOTS} files`);
    else if (!shots.every((shot) => isPackagePath(shot) && /\.(png|webp)$/.test(shot))) errors.push("screenshots must be .png or .webp files inside the package");
    else if (new Set(shots).size !== shots.length) errors.push("screenshots lists a file twice");
  }

  if (!Array.isArray(input.games) || !input.games.every(isGameId)) {
    errors.push("games must be an array of game ids (empty means any game)");
  }
  if (input.personalWorkspaces !== undefined && typeof input.personalWorkspaces !== "boolean") errors.push("personalWorkspaces must be true or false");
  else if (input.personalWorkspaces === true && Array.isArray(input.games) && input.games.length > 0) {
    errors.push("personalWorkspaces can only be true for a module made for any game (games is empty)");
  }
  if (input.workspaces !== undefined) errors.push("workspaces was renamed personalWorkspaces; use that");
  else if (input.personalWorkspaces !== undefined && !officialId(input) && !needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_PERSONAL_WORKSPACES)) {
    errors.push(`personalWorkspaces needs a minTavora newer than ${LAST_TAVORA_WITHOUT_PERSONAL_WORKSPACES}, because older Tavoras refuse it`);
  }

  const wideAllowed = officialId(input) || needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_WIDE_LAYOUT);
  checkViewport(input.viewport, "viewport", errors, wideAllowed);
  if (input.panels !== undefined) {
    const minTavora = { minTavora: typeof input.minTavora === "string" ? input.minTavora : "" };
    checkPanels(input.panels, errors, {
      inGameAllowed: officialId(input) || needsNewerTavora(minTavora, LAST_TAVORA_WITHOUT_IN_GAME_PANELS),
      wideAllowed,
      withGameAllowed: officialId(input) || needsNewerTavora(minTavora, LAST_TAVORA_WITHOUT_WITH_GAME_PANELS),
      builtIn: officialId(input),
      forGames: Array.isArray(input.games) && input.games.length > 0,
    });
  }
  if (input.panelLayout !== undefined) {
    const types = Array.isArray(input.panels) ? new Set(input.panels.filter(isRecord).map((type) => type.id).filter(isPanelTypeId)) : null;
    const allowed = officialId(input) || needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_PANEL_LAYOUT);
    checkPanelLayout(input.panelLayout, types, allowed, errors);
  }
  if (input.inGame !== undefined) {
    if (typeof input.inGame !== "boolean") errors.push("inGame must be true or false");
    else if (input.inGame && input.panels !== undefined) errors.push("inGame is for a module without panel types; set it on the panel types instead");
    else if (input.inGame && !officialId(input) && !needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_MODULE_IN_GAME)) errors.push(`inGame needs a minTavora newer than ${LAST_TAVORA_WITHOUT_MODULE_IN_GAME}, because older Tavoras refuse it`);
  }
  if (input.actions !== undefined) checkActions(input.actions, errors);
  if (input.translations !== undefined) checkTranslations(input, errors);
  if (input.leaderboards !== undefined) checkLeaderboards(input, errors);
  if (input.accounts !== undefined) checkAccounts(input, errors);
  if (input.overlay !== undefined) {
    if (!isPackagePath(input.overlay)) errors.push("overlay must be a relative path inside the package");
    else if (!input.overlay.endsWith(".html")) errors.push("overlay must be an .html file");
  }
  if (input.overlaySize !== undefined) {
    const size = input.overlaySize;
    if (!isRecord(size) || !isDimension(size.width) || !isDimension(size.height) || Object.keys(size).some((key) => key !== "width" && key !== "height")) {
      errors.push("overlaySize must be { width, height } in pixels");
    } else if (input.overlay === undefined) errors.push("overlaySize needs an overlay page");
    else if (!officialId(input) && !needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_OVERLAY_SIZE)) {
      errors.push(`overlaySize needs a minTavora newer than ${LAST_TAVORA_WITHOUT_OVERLAY_SIZE}, because older Tavoras refuse it`);
    }
  }

  const permissions = input.permissions;
  if (!isRecord(permissions) || !Array.isArray(permissions.network)) {
    errors.push("permissions.network must be an array");
  } else {
    const hosts = permissions.network as unknown[];
    if (hosts.length > MAX_NETWORK_HOSTS) errors.push(`permissions.network may name at most ${MAX_NETWORK_HOSTS} hosts`);
    const bad = hosts.filter((host) => !isNetworkEntry(host));
    if (bad.length > 0) {
      errors.push(
        `permissions.network must list exact public host names such as api.example.com (lowercase, no scheme, port or wildcard) or a program on this PC as localhost:<port> (${MIN_LOCAL_PORT} to 65535, not a blocked port): ${bad.slice(0, 3).map(String).join(", ")}`,
      );
    } else if (new Set(hosts).size !== hosts.length) {
      errors.push("permissions.network lists a host twice");
    } else if (hosts.some(isLocalPort) && !officialId(input) && !needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_LOCAL_PORTS)) {
      errors.push(`localhost:<port> in permissions.network needs a minTavora newer than ${LAST_TAVORA_WITHOUT_LOCAL_PORTS}, because older Tavoras refuse it`);
    }
  }
  if (isRecord(permissions)) {
    const unsupported = Object.keys(permissions).filter((key) => key !== "network" && key !== "connectors" && key !== "onRequest" && key !== "webAssembly" && key !== "folders" && key !== "organize");
    if (unsupported.length > 0) errors.push(`unsupported permissions: ${unsupported.join(", ")}`);
    if ("folders" in permissions) {
      const folders = permissions.folders;
      if (!Array.isArray(folders) || folders.length === 0 || folders.length > MAX_FOLDERS) errors.push(`permissions.folders must list 1 to ${MAX_FOLDERS} folders`);
      else {
        const problems = folders.map(folderAccessProblem).map((problem, index) => (problem ? `permissions.folders[${index}] ${problem}` : null)).filter((problem) => problem !== null);
        if (problems.length > 0) errors.push(...problems.slice(0, 3));
        else if (new Set(folders.map((entry) => (entry as FolderAccess).path)).size !== folders.length) errors.push("permissions.folders lists a folder twice");
        else if (!officialId(input) && !needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_FOLDERS)) {
          errors.push(`permissions.folders needs a minTavora newer than ${LAST_TAVORA_WITHOUT_FOLDERS}, because older Tavoras refuse it`);
        } else if (
          folders.some((entry) => splitFolderPath((entry as FolderAccess).path)?.root === "AppData/LocalLow") &&
          !officialId(input) &&
          !needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_LOCALLOW_FOLDERS)
        ) {
          errors.push(`AppData/LocalLow in permissions.folders needs a minTavora newer than ${LAST_TAVORA_WITHOUT_LOCALLOW_FOLDERS}, because older Tavoras refuse it`);
        } else if (
          folders.some((entry) => (entry as FolderAccess).files !== undefined) &&
          !officialId(input) &&
          !needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_FOLDER_FILES)
        ) {
          errors.push(`files in permissions.folders needs a minTavora newer than ${LAST_TAVORA_WITHOUT_FOLDER_FILES}, because older Tavoras refuse it`);
        } else if (
          folders.some((entry) => isAppDataRoot(splitFolderPath((entry as FolderAccess).path)?.root)) &&
          !officialId(input) &&
          !needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_APPDATA_FOLDERS)
        ) {
          errors.push(`AppData/Local and AppData/Roaming in permissions.folders need a minTavora newer than ${LAST_TAVORA_WITHOUT_APPDATA_FOLDERS}, because older Tavoras refuse them`);
        } else if (
          folders.some((entry) => splitFolderPath((entry as FolderAccess).path)?.root === STEAM_CLOUD_ROOT) &&
          !officialId(input) &&
          !needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_STEAM_CLOUD_FOLDERS)
        ) {
          errors.push(`${STEAM_CLOUD_ROOT} in permissions.folders needs a minTavora newer than ${LAST_TAVORA_WITHOUT_STEAM_CLOUD_FOLDERS}, because older Tavoras refuse it`);
        } else if (
          folders.some((entry) => isGameInstall(entry as FolderAccess)) &&
          !officialId(input) &&
          !needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_GAME_FOLDERS)
        ) {
          errors.push(`${GAME_ROOT}/ in permissions.folders needs a minTavora newer than ${LAST_TAVORA_WITHOUT_GAME_FOLDERS}, because older Tavoras refuse it`);
        } else if (
          folders.some((entry) => (entry as FolderAccess).save !== undefined) &&
          !officialId(input) &&
          !needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_FOLDER_SAVE)
        ) {
          errors.push(`save in permissions.folders needs a minTavora newer than ${LAST_TAVORA_WITHOUT_FOLDER_SAVE}, because older Tavoras refuse it`);
        } else if (
          folders.some((entry) => ((entry as FolderAccess).save ?? []).some((pattern) => !SAVE_TYPES_BEFORE_RULES.includes(savePatternType(pattern) ?? ""))) &&
          !officialId(input) &&
          !needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_FILE_RULES)
        ) {
          errors.push(`save of a type other than ${SAVE_TYPES_BEFORE_RULES.join(", ")} needs a minTavora newer than ${LAST_TAVORA_WITHOUT_FILE_RULES}, because older Tavoras refuse it`);
        }
      }
    }
    if ("organize" in permissions) {
      const { organize } = permissions;
      const folders = Array.isArray(permissions.folders) ? permissions.folders.filter(isFolderAccess) : [];
      if (!Array.isArray(organize) || organize.length === 0 || organize.length > MAX_FOLDERS) errors.push(`permissions.organize must list 1 to ${MAX_FOLDERS} folders`);
      else {
        const problems = organize.map((entry) => organizeAccessProblem(entry, folders)).map((problem, index) => (problem ? `permissions.organize[${index}] ${problem}` : null)).filter((problem) => problem !== null);
        if (problems.length > 0) errors.push(...problems.slice(0, 3));
        else if (new Set(organize.map((entry) => (entry as OrganizeAccess).path)).size !== organize.length) errors.push("permissions.organize lists a folder twice");
        else if (!officialId(input) && !needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_ORGANIZE)) {
          errors.push(`permissions.organize needs a minTavora newer than ${LAST_TAVORA_WITHOUT_ORGANIZE}, because older Tavoras refuse it`);
        } else if (
          organize.some((entry) => (entry as OrganizeAccess).types.some((type) => !ORGANIZE_TYPES_BEFORE_RULES.includes(type))) &&
          !officialId(input) &&
          !needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_FILE_RULES)
        ) {
          errors.push(`organizing a type other than ${ORGANIZE_TYPES_BEFORE_RULES.join(", ")} needs a minTavora newer than ${LAST_TAVORA_WITHOUT_FILE_RULES}, because older Tavoras refuse it`);
        }
      }
    }
    if ("connectors" in permissions) {
      const connectors = permissions.connectors;
      if (!Array.isArray(connectors) || !connectors.every(isConnector)) errors.push(`permissions.connectors must list connectors Tavora has: ${CONNECTORS.join(", ")}`);
      else if (new Set(connectors).size !== connectors.length) errors.push("permissions.connectors lists a connector twice");
    }
    // What a module reads in files that can hold passwords or tokens must not be able to leave this PC, whatever its
    // version or minTavora: every Tavora that knows the rule refuses such a manifest, and the catalog with it.
    {
      const folders = Array.isArray(permissions.folders) ? permissions.folders.filter(isFolderAccess) : [];
      const network = Array.isArray(permissions.network) ? permissions.network.filter((entry): entry is string => typeof entry === "string") : [];
      const connectors = Array.isArray(permissions.connectors) ? permissions.connectors.filter(isConnector) : [];
      const outside = reachesOut({ network, connectors });
      if (outside.length > 0 && folders.some(readsSecretFiles)) {
        errors.push(`permissions.folders reads or saves files that can hold passwords or tokens (${SECRET_FILE_TYPES.map((type) => `.${type}`).join(", ")}), so the module may only reach this PC: localhost:<port> in permissions.network, no websites and no ${OUTBOUND_CONNECTORS.join(" or ")} connector. It reaches ${outside.join(", ")}`);
      }
    }
    if ("webAssembly" in permissions && typeof permissions.webAssembly !== "boolean") errors.push("permissions.webAssembly must be true or false");
    // The app refuses to load it for anyone else, so it is refused here, before it can be installed or published.
    else if (permissions.webAssembly === true && !officialId(input)) errors.push("permissions.webAssembly is only for Tavora's own modules");
    if ("onRequest" in permissions) {
      const later = permissions.onRequest;
      const listed: unknown[] = Array.isArray(permissions.connectors) ? permissions.connectors : [];
      if (!Array.isArray(later) || !later.every((name) => ON_REQUEST_CONNECTORS.includes(name as Connector))) {
        errors.push(`permissions.onRequest may only list ${ON_REQUEST_CONNECTORS.join(", ")}`);
      } else if (new Set(later).size !== later.length) errors.push("permissions.onRequest lists a connector twice");
      else if (!later.every((name) => listed.includes(name))) errors.push("permissions.onRequest may only list connectors that permissions.connectors lists");
    }
    const overlayConnector = Array.isArray(permissions.connectors) && permissions.connectors.includes("stream-overlay");
    // Without the connector the page serves game overlays only, which older Tavoras refuse: the manifest says so by minTavora.
    if (input.overlay !== undefined && !overlayConnector && !officialId(input) && !needsNewerTavora({ minTavora: typeof input.minTavora === "string" ? input.minTavora : "" }, LAST_TAVORA_WITHOUT_GAME_OVERLAYS)) {
      errors.push(`overlay without the "stream-overlay" connector needs a minTavora newer than ${LAST_TAVORA_WITHOUT_GAME_OVERLAYS}, because older Tavoras refuse it`);
    }
    if (overlayConnector && input.overlay === undefined) errors.push('the "stream-overlay" connector needs an overlay page');
    const leaderboardsConnector = Array.isArray(permissions.connectors) && permissions.connectors.includes("leaderboards");
    if (leaderboardsConnector && input.leaderboards === undefined) errors.push('the "leaderboards" connector needs leaderboards');
    if (!leaderboardsConnector && input.leaderboards !== undefined) errors.push('leaderboards need the "leaderboards" connector');
  }

  const extra = Object.keys(input).filter((key) => !FIELDS.includes(key) && key !== "workspaces");
  if (extra.length > 0) errors.push(`unknown fields: ${extra.join(", ")}`);

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, manifest: withBoardNames(input) as unknown as ModuleManifest };
}
/**
 * Who may publish updates for Tavora's own modules (ids starting with `tavora.`) through the catalogue: one pinned
 * publisher key (its 32-hex fingerprint) and the one account it is linked to. Either empty means the catalogue
 * accepts none and the app loads no downloaded copy.
 */
export const TAVORA_PUBLISHER_KEY = "64e602936197d758ddd40c90c6aa1568";
export const TAVORA_ACCOUNT_ID = "ouJVNmLvP3xZm6u5LQ23jg";

/** The pinned key and account as a pair; either empty: nobody may publish Tavora's own modules. */
export interface OfficialPins {
  key: string;
  account: string;
}

export const OFFICIAL_PINS: Readonly<OfficialPins> = { key: TAVORA_PUBLISHER_KEY, account: TAVORA_ACCOUNT_ID };

/** Whether Tavora's own modules may update from the catalogue: both pins are set. */
export const officialOn = (pins: OfficialPins) => pins.key !== "" && pins.account !== "";

/** Longest chain of successions followed; more is not a real account's history. */
const MAX_SUCCESSIONS = 16;

/** A signed statement that `new` replaces `old` in an account. */
export interface SuccessionStatement {
  old: string;
  new: string;
  account: string;
}

/**
 * The first key of a key's account by its signed successions, and that account (null for a key with no succession).
 * The one rule behind whose data a key's modules use, shared by the app and the catalogue service.
 */
export function firstKeyOf(statements: readonly SuccessionStatement[], fingerprint: string): { key: string; account: string | null } {
  // A key named as the new key of two different old keys has no clear owner: neither is followed.
  const before = new Map<string, { old: string; account: string } | null>();
  for (const { old, new: next, account } of statements) {
    const known = before.get(next);
    before.set(next, known === undefined || (known?.old === old && known.account === account) ? { old, account } : null);
  }
  let key = fingerprint;
  let account: string | null = null;
  const seen = new Set([key]);
  for (let i = 0; i < MAX_SUCCESSIONS; i++) {
    const step = before.get(key);
    // Every step stays in the one account, and a loop goes nowhere.
    if (!step || (account !== null && step.account !== account) || seen.has(step.old)) break;
    account = step.account;
    key = step.old;
    seen.add(key);
  }
  return { key, account };
}

/**
 * Whether a signer may sign Tavora's own modules: its first key is the pinned key, every succession step on the way
 * belongs to the pinned account, and it is not revoked for this zip. Never with an empty pin.
 */
export function isOfficialSigner(first: { key: string; account: string | null }, revoked: boolean, pins: OfficialPins): boolean {
  return officialOn(pins) && first.key === pins.key && (first.account === null || first.account === pins.account) && !revoked;
}

export * from "./api-reasons.ts";
export * from "./account-services.ts";
