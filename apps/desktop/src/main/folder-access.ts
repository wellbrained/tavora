// Folders on this PC a module may read (manifest permissions.folders, the decision log of 2026-11-05). The manifest
// names a folder below Documents, Saved Games, AppData\LocalLow (a game's own folder there, 2026-11-13), or AppData\Local
// and Roaming or Steam's cloud saves (one game's folder, which the user confirms in the folder dialog, 2026-11-30), or
// a game's install folder anywhere on a local drive (`Game/<game>`, found in Windows' list of installed programs or
// chosen, and confirmed by the user, 2026-12-01), and the files it may see, by extension, exact name or pattern (in an
// install folder, by paths inside it); the user grants it like any other permission (grants.ts). The module may
// list it (subfolders too), read the files of its `read` extensions and the ones named in `files`, see the files of its
// `names` extensions by name, and hear about changes, never in a folder that starts with a dot (.git) and never a file
// whose name often holds a secret (isSecretFileName). It never writes,
// never follows a link out of the folder and never learns where the folder is: it names the folder by its manifest path
// and every file by its path inside it. When the folder is not where the manifest says, the user can show Tavora where
// it is, in the system's own folder dialog; that choice stays on this PC (outside backups and cloud copies), per
// publisher and module.

import { realpathSync, watch, type FSWatcher, type Stats } from "node:fs";
import { lstat, readdir, realpath, stat, type FileHandle } from "node:fs/promises";
import path from "node:path";
import {
  folderFileMatches, folderKey, GAME_ROOT, installFileMatches, installFolderLeads, isAppDataGameFolder, isAppDataRoot, isConfirmedFolder, isExactInstallPath, isFolderName, isGameInstall,
  isLocalLowGameFolder, isModuleId, isOwnerId, isSecretFileName, KEY_EXTENSIONS, splitFolderPath, STEAM_CLOUD_ROOT, type FolderAccess, type FolderRoot,
} from "@tavora/module-schema";
import {
  FOLDER_READ_BUDGET_BYTES, FOLDER_READ_WINDOW_MS, isPathInFolder, MAX_FOLDER_RANGE_BYTES, type FolderChange, type FolderEntry, type FolderListing, type FolderRange, type FolderState,
  type PickNearFolder,
} from "@tavora/sdk/protocol";
import { readBody } from "./clipboard-http";
import { HostError } from "./errors";
import { isFileId, openChecked, sameFileId, type FileId } from "./fsutil";
import { isInside, isInsideOrSame } from "./path-inside";
import { SAVED_FILES, SavedFile } from "./saved-file";
import { isSteamCloudPlace, steamCloudPlaces } from "./steam-cloud";

export const FOLDER_ACCESS_DIR = "folder-access";
/** Most files one listing holds, and most folders below the granted one it goes into. */
export const MAX_FOLDER_FILES = 20_000;
export const MAX_FOLDER_LEVELS = 8;
/** Most folders one listing looks into, so a huge tree with few matching files can't hold Tavora up. */
export const MAX_FOLDER_DIRECTORIES = 5_000;
/** The biggest file a module may read from a folder. */
export const MAX_FOLDER_READ_BYTES = 50 * 1024 * 1024;
/** How long changes gather before the module hears of them, and most changed paths in one notice. */
const CHANGE_WAIT_MS = 400;
const MAX_CHANGES = 500;
/** A Windows 8.3 short name, such as PASSWO~1.TXT. */
const SHORT_NAME = /^[^.~]{1,6}~[0-9]+(?:\.[^.]{0,3})?$/;
/**
 * Folders that hold a browser's or WebView2's profile, with sign-ins in plain files (site storage, cookies), wherever
 * they are: never listed, read or reported, under any root, as if they weren't there. Lowercase; compared without
 * regard to case. A folder that directly holds a file named PROFILE_MARKER (Chromium's User Data folder) counts too.
 */
export const BROWSER_PROFILE_FOLDERS: readonly string[] = ["ebwebview", "local storage", "session storage", "indexeddb", "user data", "network", "cookies"];
const PROFILE_MARKER = "Local State";
/** Whether one of these folders starts with a dot (.git, .aws): they hold other programs' settings and sign-ins. */
const hasDotFolder = (folders: readonly string[]) => folders.some((folder) => folder.startsWith("."));
export const isProfileName = (name: string) => BROWSER_PROFILE_FOLDERS.includes(name.toLowerCase());

/**
 * The programs that make a folder a game launcher's own (Steam, Battle.net, GOG Galaxy, the EA app, Ubisoft Connect,
 * the Epic Games Launcher), each with the folder inside it where it installs games, when it has one (`steamapps/common`).
 * A launcher's folder keeps its sign-ins and settings: no module reads in it, under any root, but a game's install folder
 * inside its games folder (isLauncherRefused). Lowercase; compared without regard to case.
 */
export const LAUNCHER_PROGRAMS: Readonly<Record<string, readonly string[] | null>> = {
  "steam.exe": ["steamapps", "common"],
  "battle.net.exe": null,
  "battle.net launcher.exe": null,
  "galaxyclient.exe": ["games"],
  "eadesktop.exe": null,
  "upc.exe": ["games"],
  "ubisoftconnect.exe": ["games"],
  "epicgameslauncher.exe": null,
  "multimc.exe": null,
  "prismlauncher.exe": null,
  "playnite.desktopapp.exe": null,
  "playnite.fullscreenapp.exe": null,
  "heroic.exe": null,
  "itch.exe": null,
};
/** A Firefox profile's own files (Firefox, Thunderbird and the browsers built on them): a folder holding both is one. */
const FIREFOX_PROFILE = ["prefs.js", "times.json"];
/** The Epic Games Launcher's own folder, by the names on its path: its program lies deep inside, in Portal\Binaries. */
const EPIC_LAUNCHER = ["epic games", "launcher"];

/** The launcher program a folder directly holds (LAUNCHER_PROGRAMS), or null. */
async function launcherIn(dir: string): Promise<string | null> {
  const items = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return items.find((item) => !item.isDirectory() && item.name.toLowerCase() in LAUNCHER_PROGRAMS)?.name.toLowerCase() ?? null;
}

/**
 * Whether a folder's own items mark it as one no module reads in: a browser profile (PROFILE_MARKER, or a Firefox
 * profile's FIREFOX_PROFILE files) or a launcher's folder.
 */
function isClosedListing(items: readonly { name: string; isDirectory(): boolean }[]): boolean {
  const files = items.filter((item) => !item.isDirectory()).map((item) => item.name.toLowerCase());
  return files.some((name) => name === PROFILE_MARKER.toLowerCase() || name in LAUNCHER_PROGRAMS) || FIREFOX_PROFILE.every((name) => files.includes(name));
}

/** Whether a folder directly holds what isClosedListing looks for. */
async function isClosedFolder(dir: string): Promise<boolean> {
  return isClosedListing(await readdir(dir, { withFileTypes: true }).catch(() => []));
}

/** Whether names on a path (inside a folder, or from the drive) go through the Epic Games Launcher's own folder. */
function throughEpicLauncher(names: readonly string[]): boolean {
  const lower = names.map((name) => name.toLowerCase());
  for (let at = 0; at + EPIC_LAUNCHER.length <= lower.length; at++) if (EPIC_LAUNCHER.every((name, index) => lower[at + index] === name)) return true;
  return false;
}

/** Whether a folder directly holds PROFILE_MARKER (anything but a folder by that name). */
async function holdsProfileMarker(dir: string): Promise<boolean> {
  const info = await lstat(path.join(dir, PROFILE_MARKER)).catch(() => null);
  return info !== null && !info.isDirectory();
}

/**
 * Whether a folder on this PC is a browser profile or lies in one: a folder on its path named like one, or it or a
 * folder above it holding PROFILE_MARKER.
 */
export async function isBrowserProfile(folder: string): Promise<boolean> {
  const resolved = path.resolve(folder);
  const { root } = path.parse(resolved);
  if (path.relative(root, resolved).split(path.sep).some(isProfileName)) return true;
  for (let at = resolved; ; ) {
    if (await holdsProfileMarker(at)) return true;
    const up = path.dirname(at);
    if (up === at) return false;
    at = up;
  }
}

/**
 * Whether `folders` below the granted folder `base` lead into a browser profile or a game launcher's folder: a name like
 * a profile's, or PROFILE_MARKER or a launcher's program (LAUNCHER_PROGRAMS) in `base` (it may have come after the
 * folder was found) or a folder on the way. A launcher's folder above `base` is isLauncherRefused's to say.
 */
export async function inBrowserProfile(base: string, folders: readonly string[]): Promise<boolean> {
  if (folders.some(isProfileName) || throughEpicLauncher([path.basename(base), ...folders])) return true;
  for (let depth = 0; depth <= folders.length; depth++) if (await isClosedFolder(path.join(base, ...folders.slice(0, depth)))) return true;
  return false;
}

/**
 * Whether a real folder is, or lies in, a game launcher's own folder (LAUNCHER_PROGRAMS, the Epic Games Launcher's):
 * only one inside the launcher's games folder (`Steam\steamapps\common\<game>`) may be read, never the launcher's
 * folder itself or anything else in it.
 */
export async function isLauncherRefused(folder: string): Promise<boolean> {
  const resolved = path.resolve(folder);
  if (throughEpicLauncher(path.relative(path.parse(resolved).root, resolved).split(path.sep))) return true;
  for (let dir = resolved; ; ) {
    const program = await launcherIn(dir);
    if (program) {
      const games = LAUNCHER_PROGRAMS[program];
      const inside = path.relative(dir, resolved).split(path.sep).filter(Boolean).map((name) => name.toLowerCase());
      if (!games || inside.length <= games.length || !games.every((name, index) => inside[index] === name)) return true;
    }
    const up = path.dirname(dir);
    if (up === dir) return false;
    dir = up;
  }
}

/**
 * A root that is one folder on this PC. Steam's cloud saves have one per account (steam-cloud.ts), and a game's install
 * folder (GAME_ROOT) is wherever the game is.
 */
type PlaceRoot = Exclude<FolderRoot, typeof STEAM_CLOUD_ROOT | typeof GAME_ROOT>;

/** Where things are on this PC, for finding and checking folders. */
export interface FolderPlaces {
  /** The folder each root of FOLDER_ROOTS stands for. */
  roots: Record<PlaceRoot, string>;
  /** Steam's folder, when it is on this PC. Its userdata folder is only for entries in Steam's cloud saves. */
  steam?: string | null;
  /**
   * Every Steam folder found since Tavora started (steamFolderFinder), `steam` among them: the userdata of each stays
   * shut for every other entry, also after a lookup found another one or none.
   */
  steamSeen?: readonly string[];
  /** The user's own folder. */
  home: string;
  /** Tavora's data folder. */
  userData: string;
  /**
   * Folders nothing inside may be read from: ProgramData, Windows and AppData's Roaming and Local. Where one of those
   * two is the place its root stands for, a game's folder in it may be (isRefusedFolder).
   */
  closed?: string[];
  /**
   * The user's own known folders (Desktop, Downloads, Pictures, OneDrive...): a folder inside one is fine, the folder
   * itself or one holding it is not, so a pick can't take in more than a manifest could name.
   */
  known?: string[];
  /**
   * Tavora's own folders on this PC, where it saves things for the user and for every module: Documents\Tavora (key
   * files, module zips, every module's saved files), Pictures\Tavora, Downloads\Tavora, the module files folder and
   * the cloud copy's folder. Nothing inside them or holding them may be read. A drive given here counts for nothing.
   */
  own?: string[];
  /**
   * Program Files and Program Files (x86): a game's install folder may be inside one (isRefusedInstall), never one of
   * them or one of Windows' own folders there (PROGRAM_FILES_REFUSED).
   */
  programFiles?: string[];
}

/**
 * Folders right inside Program Files that are Windows' or shared by every program, never a game's install folder nor
 * one holding it. Lowercase; compared without regard to case.
 */
export const PROGRAM_FILES_REFUSED: readonly string[] = [
  "windowsapps", "modifiablewindowsapps", "common files", "windows defender", "windows defender advanced threat protection", "windows mail", "windows media player", "windows nt",
  "windows photo viewer", "windows portable devices", "windows security", "windows sidebar", "windowspowershell", "internet explorer", "microsoft", "microsoft update health tools",
  "reference assemblies", "msbuild", "dotnet", "uninstall information",
];

const win = process.platform === "win32";
const same = (a: string) => (win ? a.toLowerCase() : a);

const resolvedPlaces = new Map<string, { forms: string[]; at: number }>();
/**
 * A place as given and with its links resolved (a profile on a junction, a redirected AppData), when that differs. A
 * place that isn't there yet (Documents\Tavora before the first save) resolves through the nearest folder above it
 * that is, so it is the same place once it is made. Kept for a minute, so a folder call doesn't ask the system about
 * every place each time.
 */
function forms(place: string): string[] {
  const kept = resolvedPlaces.get(place);
  if (kept && Date.now() - kept.at < 60_000) return kept.forms;
  let found = [place];
  const given = path.resolve(place);
  const rest: string[] = [];
  for (let at = given; ; ) {
    try {
      const real = path.join(realpathSync.native(at), ...rest);
      if (same(real) !== same(given)) found = [place, real];
      break;
    } catch {
      // Not there: try the folder above, up to the drive, which counts as given.
      const up = path.dirname(at);
      if (up === at) break;
      rest.unshift(path.basename(at));
      at = up;
    }
  }
  if (resolvedPlaces.size > 200) resolvedPlaces.clear();
  resolvedPlaces.set(place, { forms: found, at: Date.now() });
  return found;
}

/** Where a root in AppData is: in the user's own folder and where `roots` says, each with its links resolved. */
function appDataPlaces(root: PlaceRoot, full: Partial<Pick<FolderPlaces, "roots">> & Pick<FolderPlaces, "home">): string[] {
  const given = full.roots?.[root];
  return [...forms(full.home).map((home) => path.join(home, ...root.split("/"))), ...(given ? [given] : [])].flatMap(forms);
}

/** Where AppData\Local and AppData\Roaming are, whose folders the user confirms (isAppDataRoot). */
function confirmedPlaces(full: Parameters<typeof appDataPlaces>[1]): string[] {
  return [...appDataPlaces("AppData/Local", full), ...appDataPlaces("AppData/Roaming", full)];
}

/** Steam's userdata folder, with its links resolved, when Steam is on this PC. */
function steamUserdata(places: FolderPlaces): string | null {
  return places.steam ? forms(path.join(places.steam, "userdata")).at(-1)! : null;
}

/**
 * Whether an entry may not read a real folder: isRefusedFolder, one in AppData\Local or Roaming that isn't exactly where
 * the entry's path says, or one in or holding Steam's userdata, where an entry in Steam's cloud saves gets exactly its
 * own folder and nothing else. So no other entry ever gets to these places, by a link or by a pick.
 */
function isRefusedFor(entry: FolderAccess, real: string, places: FolderPlaces): boolean {
  if (isGameInstall(entry)) return isRefusedInstall(real, places);
  if (isRefusedFolder(real, places)) return true;
  const { root, names } = splitFolderPath(entry.path) ?? { root: undefined, names: [] };
  if (confirmedPlaces(places).some((place) => isInsideOrSame(real, place))) {
    const own = root && root !== STEAM_CLOUD_ROOT && root !== GAME_ROOT && isAppDataRoot(root) ? appDataPlaces(root, places) : [];
    if (!own.some((place) => same(path.join(place, ...names)) === same(real))) return true;
  }
  const userdata = steamUserdata(places);
  if (root === STEAM_CLOUD_ROOT) return !userdata || !isSteamCloudPlace(entry, real, userdata);
  return allSteamUserdata(places).some((folder) => isInsideOrSame(real, folder) || isInsideOrSame(folder, real));
}

/** The userdata folder of Steam now and of every Steam folder found before (FolderPlaces.steamSeen), links resolved. */
function allSteamUserdata(places: FolderPlaces): string[] {
  return [places.steam, ...(places.steamSeen ?? [])].flatMap((steam) => (steam ? forms(path.join(steam, "userdata")) : []));
}

/**
 * Whether a real folder may never be a game's install folder (`Game/<game>`), as far as its place tells: what
 * isRefusedFolder refuses, anything in AppData (none of its games' folders either), Program Files and Program Files (x86)
 * themselves and Windows' own folders in them (PROGRAM_FILES_REFUSED), and Steam's folders (its own, as Steam knows
 * it, and its userdata). A launcher's folder is isLauncherRefused's to say, as that needs the drive.
 */
export function isRefusedInstall(real: string, places: FolderPlaces): boolean {
  if (isRefusedFolder(real, places)) return true;
  const appData = [
    ...forms(places.home).map((home) => path.join(home, "AppData")),
    ...(["AppData/LocalLow", "AppData/Local", "AppData/Roaming"] as const).flatMap((root) => appDataPlaces(root, places)),
  ].flatMap(forms);
  if (appData.some((place) => isInsideOrSame(real, place))) return true;
  for (const programs of (places.programFiles ?? []).flatMap(forms)) {
    if (isInsideOrSame(programs, real)) return true;
    if (isInside(real, programs) && PROGRAM_FILES_REFUSED.includes(path.relative(programs, real).split(path.sep)[0]!.toLowerCase())) return true;
  }
  if (allSteamUserdata(places).some((userdata) => isInsideOrSame(real, userdata) || isInsideOrSame(userdata, real))) return true;
  const steam = [places.steam, ...(places.steamSeen ?? [])].flatMap((folder) => (folder ? forms(folder) : []));
  return steam.some((folder) => isInsideOrSame(folder, real) || (isInside(real, folder) && !isInsideSteamGames(real, folder)));
}

/** Whether a real folder lies inside a Steam folder's games folder (`steamapps\common\<game>`), not just in Steam's. */
function isInsideSteamGames(real: string, steam: string): boolean {
  const inside = path.relative(steam, real).split(path.sep).map((name) => name.toLowerCase());
  return inside.length > 2 && inside[0] === "steamapps" && inside[1] === "common";
}

/** Whether a real folder holds every file a game's install folder entry names exactly (isExactInstallPath), so it is that game's. */
export async function holdsInstallFiles(real: string, entry: FolderAccess): Promise<boolean> {
  const exact = (entry.files ?? []).filter(isExactInstallPath);
  if (exact.length === 0) return false;
  for (const item of exact) {
    const file = await exactly(real, item.split("/"));
    if (!file || !(await lstat(file).catch(() => null))?.isFile()) return false;
  }
  return true;
}

/**
 * Whether a real folder may be an entry's game install folder now: not refused by its place (isRefusedInstall), no
 * launcher's folder or browser profile, and holding the files the entry names exactly.
 */
async function isUsableInstall(entry: FolderAccess, real: string, places: FolderPlaces): Promise<boolean> {
  if (isRefusedInstall(real, places)) return false;
  // Every folder call asks, and the profile and launcher checks read every folder up to the drive: a pass is kept a
  // few seconds. The game's own files are looked at every time.
  const key = same(real);
  const kept = usableInstalls.get(key);
  if (!(kept !== undefined && Date.now() - kept < USABLE_INSTALL_MS && Date.now() >= kept)) {
    if ((await isBrowserProfile(real)) || (await isLauncherRefused(real))) {
      usableInstalls.delete(key);
      return false;
    }
    if (usableInstalls.size > 200) usableInstalls.clear();
    usableInstalls.set(key, Date.now());
  }
  return holdsInstallFiles(real, entry);
}
/** When each folder last passed isUsableInstall's profile and launcher checks. */
const usableInstalls = new Map<string, number>();
const USABLE_INSTALL_MS = 5_000;

/**
 * A folder no module may read, whatever the user picks: a network or device path, a drive, the user's own folder or
 * one holding it, another user's folder, a dot-folder of the user's (.ssh, .aws...), anything in AppData, ProgramData
 * or Windows, Tavora's data folder and its own folders such as Documents\Tavora (anything in them or holding them),
 * and the known folders themselves (Documents, Saved Games, Desktop, Downloads...) or one holding them. A folder inside
 * a known folder, such as Documents\My Game, is fine, unless a folder on the way there starts with a dot
 * (Documents\My Game\.git); the same goes for one outside the known folders. Every place counts as given and with its
 * links resolved.
 *
 * The one way into AppData is a game's folder as a manifest could name it: in LocalLow at least a company and a game
 * folder (isLocalLowGameFolder), in Local and Roaming at least the game's (isAppDataGameFolder), the first folder never
 * one of the system's, a browser's or another program's. Only the folder really there counts: `folder` is a real path,
 * so a junction into another program's folder ends up there and is refused. Whether an entry may go into Local, Roaming
 * or Steam's userdata at all is isRefusedFor's to say.
 */
export function isRefusedFolder(folder: string, full: Partial<FolderPlaces> & Pick<FolderPlaces, "home" | "userData">): boolean {
  const resolved = path.resolve(folder);
  if (win && (resolved.startsWith("\\\\") || resolved.startsWith("//"))) return true;
  const root = same(path.parse(resolved).root);
  if (root === same(resolved) || root === same(resolved + path.sep)) return true;
  const homes = forms(full.home);
  // Below LocalLow, Local and Roaming (also where they really are, when they are links), only a game's folder.
  const low = appDataPlaces("AppData/LocalLow", full);
  const confirmed = confirmedPlaces(full);
  if (low.some((place) => isInsideOrSame(resolved, place) && !isLocalLowGameFolder(path.relative(place, resolved).split(path.sep)))) return true;
  if (confirmed.some((place) => isInsideOrSame(resolved, place) && !isAppDataGameFolder(path.relative(place, resolved).split(path.sep)))) return true;
  for (const home of homes) {
    if (isInsideOrSame(home, resolved)) return true;
    // Another user's folder: inside the folder that holds the user's own (such as Users), but not inside the user's own.
    // Not when the user's folder sits right on a drive, where that would be the whole drive.
    const users = path.dirname(home);
    if (same(path.parse(users).root) !== same(users) && isInsideOrSame(resolved, users) && !isInsideOrSame(resolved, home)) return true;
    if (isInsideOrSame(resolved, home)) {
      const first = path.relative(home, resolved).split(path.sep)[0] ?? "";
      if (first.startsWith(".")) return true;
    }
    if (isInsideOrSame(resolved, path.join(home, "AppData")) && ![...low, ...confirmed].some((place) => isInsideOrSame(resolved, place))) return true;
  }
  // Local and Roaming themselves are among the closed places; what is in them was checked above.
  const checked = new Set(confirmed.map((place) => same(path.resolve(place))));
  for (const closed of (full.closed ?? []).flatMap(forms)) if (!checked.has(same(path.resolve(closed))) && isInsideOrSame(resolved, closed)) return true;
  // A drive as one of Tavora's own folders would shut every folder on it: drives are refused on their own above.
  const own = (full.own ?? []).filter((place) => same(path.parse(path.resolve(place)).root) !== same(path.resolve(place)));
  for (const data of [full.userData, ...own].flatMap(forms)) if (isInsideOrSame(resolved, data) || isInsideOrSame(data, resolved)) return true;
  const known = [...(full.known ?? []), ...Object.values(full.roots ?? {})].flatMap(forms);
  // Counted below the deepest of the user's own places it is in, so a Documents moved into a dot-folder stays fine.
  const top = [...homes, ...known].filter((place) => isInsideOrSame(resolved, place)).reduce((a, b) => (b.length > a.length ? b : a), path.parse(resolved).root);
  if (hasDotFolder(path.relative(top, resolved).split(path.sep))) return true;
  return known.some((place) => isInsideOrSame(place, resolved));
}

/**
 * Where the manifest says the folder is: its root's folder, then the names below it. In Steam's cloud saves, where each
 * account has its own, the one of the account that used the game last, or null when there is none. `unlessTied`:
 * also null when two accounts used it last at the same time.
 */
async function defaultFolder(entry: FolderAccess, places: FolderPlaces, unlessTied = false): Promise<string | null> {
  const { root, names } = splitFolderPath(entry.path)!;
  // A game's install folder has no place a manifest could name: the user confirms the one Tavora finds (guessInstall).
  if (root === GAME_ROOT) return null;
  if (root !== STEAM_CLOUD_ROOT) return path.join(places.roots[root], ...names);
  const userdata = steamUserdata(places);
  const found = userdata ? await steamCloudPlaces(entry, userdata) : [];
  const [last, next] = found.filter(({ folder }) => !isRefusedFor(entry, folder, places));
  return last && !(unlessTied && next?.syncedAt === last.syncedAt) ? last.folder : null;
}

/**
 * The folder the user showed Tavora for a manifest path, kept per publisher and module, never given to a module. The
 * file maps each manifest path to its folder, with the file's `version` next to them (a manifest path always has a
 * "/", so it is never "version"; Tavora 0.24 skips it as it isn't a folder).
 */
export class ChosenFolders {
  private readonly file: SavedFile;
  constructor(userData: string, owner: string, moduleId: string) {
    if (!isOwnerId(owner) || !isModuleId(moduleId)) throw Error("Invalid folder scope");
    this.file = new SavedFile(path.join(userData, FOLDER_ACCESS_DIR, owner, moduleId, "folders.json"), SAVED_FILES.chosenFolders);
  }
  /**
   * The folders chosen. A file a newer Tavora wrote is copied aside and one that is damaged set aside (SavedFile);
   * one that can't be read right now throws, so set() never writes over it.
   */
  private async all(): Promise<Record<string, string>> {
    return chosen(await this.file.read());
  }
  async get(folder: string): Promise<string | undefined> {
    return (await this.all().catch(() => ({}) as Record<string, string>))[folder];
  }
  /** Read and written in one turn of the file, so two at once can't drop each other's. */
  async set(folder: string, place: string | null): Promise<void> {
    await this.file.update((saved) => {
      const all = chosen(saved);
      if (place) all[folder] = place;
      else delete all[folder];
      return all;
    });
  }
}

/** The folders a saved file names, each by its manifest path; the version next to them is not a folder. */
function chosen(saved: Record<string, unknown> | null): Record<string, string> {
  return Object.fromEntries(Object.entries(saved ?? {}).filter((pair): pair is [string, string] => typeof pair[1] === "string" && path.isAbsolute(pair[1])));
}

/**
 * The folder a module reads for an entry, links resolved: the one the user chose, else where the manifest says. Null
 * when it isn't there, isn't a folder or is one the entry may not read. For an entry in AppData\Local, Roaming or Steam's
 * cloud saves it is exactly the folder the user chose: never the manifest's place by itself, nor one a link put in its
 * place since.
 */
export async function findFolder(entry: FolderAccess, chosen: ChosenFolders, places: FolderPlaces): Promise<string | null> {
  const picked = await chosen.get(entry.path);
  if (!picked && isConfirmedFolder(entry)) return null;
  try {
    const place = picked ?? (await defaultFolder(entry, places));
    if (!place) return null;
    const real = await realpath(place);
    if (isConfirmedFolder(entry) && same(real) !== same(path.resolve(place))) return null;
    if (!(await stat(real)).isDirectory() || isRefusedFor(entry, real, places) || (await isBrowserProfile(real))) return null;
    if (isGameInstall(entry) && !(await isUsableInstall(entry, real, places))) return null;
    return real;
  } catch {
    return null;
  }
}

/**
 * Whether files may be organized in a real folder (organize-host.ts), now and when it is undone: one a module may read,
 * still exactly there, and never anywhere in AppData or Steam's cloud saves. A folder of Documents the user showed Tavora
 * may be a game's in LocalLow, which is fine to read only.
 */
export async function isOrganizableFolder(folder: string, places: FolderPlaces): Promise<boolean> {
  const real = await realpath(folder).catch(() => null);
  if (!real || same(real) !== same(path.resolve(folder)) || !(await stat(real).catch(() => null))?.isDirectory()) return false;
  const appData = [
    ...forms(places.home).map((home) => path.join(home, "AppData")),
    ...(["AppData/LocalLow", "AppData/Local", "AppData/Roaming"] as const).flatMap((root) => appDataPlaces(root, places)),
  ].flatMap(forms);
  if (appData.some((place) => isInsideOrSame(real, place))) return false;
  if (allSteamUserdata(places).some((userdata) => isInsideOrSame(real, userdata) || isInsideOrSame(userdata, real))) return false;
  return !isRefusedFolder(real, places) && !(await isBrowserProfile(real));
}

/** Whether `files` lists this name (never a path), by name or by pattern; never one that can hold a secret. */
function isListedName(name: string, entry: FolderAccess): boolean {
  return entry.files?.some((item) => folderFileMatches(item, name)) === true;
}

/** Shows the system's folder dialog for a folder of a module. */
export interface FolderPicker {
  /** Where things are on this PC, looked up when a call needs them. */
  places(): FolderPlaces | Promise<FolderPlaces>;
  /** The system's folder dialog, starting at `start`; the folder picked, or undefined when it was closed. */
  pick(start: string | undefined, entry: FolderAccess): Promise<string | undefined>;
  /**
   * Tells the user a folder they picked can't be used (a drive, their own folder, another program's, Tavora's data), or
   * for a game's install folder, that it isn't the game's.
   */
  refused(entry: FolderAccess): void;
  /**
   * Where a launcher says a game is installed (Windows' list of installed programs, Steam, Epic, GOG), by the game's name
   * as a `Game/<game>` path names it; undefined when none does. Only a start for guessInstall, which checks it.
   */
  installFolder?(game: string): Promise<string | undefined>;
}

/** The manifest's own place of an entry, links resolved, when it is a folder now; else undefined. */
async function realDefault(entry: FolderAccess, places: FolderPlaces, unlessTied = false): Promise<string | undefined> {
  const folder = await defaultFolder(entry, places, unlessTied);
  const real = folder ? await realpath(folder).catch(() => undefined) : undefined;
  return real && (await stat(real).catch(() => null))?.isDirectory() ? real : undefined;
}

/** realDefault, when the entry may read it: never one isRefusedFor refuses or a browser profile. */
async function usableDefault(entry: FolderAccess, places: FolderPlaces, unlessTied = false): Promise<string | undefined> {
  const real = await realDefault(entry, places, unlessTied);
  return real && !isRefusedFor(entry, real, places) && !(await isBrowserProfile(real)) ? real : undefined;
}

/**
 * Where the file picker starts for an entry (files.pickReadOnly's `near.folder`), or `inside` it: the folder the module
 * would read (findFolder), also without a grant; for one in AppData\Local, Roaming or Steam's cloud saves that the user
 * hasn't chosen yet, the one the manifest names, as the dialog to choose it would start there. Undefined when that
 * isn't there or may not be read, when two Steam accounts used the game last at the same time, and when a folder of
 * `inside` is missing, a link or a browser profile. It is only ever handed to the system's dialog.
 */
async function startFolder(entry: FolderAccess, inside: string[], chosen: ChosenFolders, places: FolderPlaces): Promise<string | undefined> {
  const found = await findFolder(entry, chosen, places);
  const base = found ?? (isConfirmedFolder(entry) && !(await chosen.get(entry.path)) ? await usableDefault(entry, places, true) : undefined);
  if (!base || inside.length === 0) return base;
  const real = await exactly(base, inside);
  return real && (await stat(real)).isDirectory() && !(await isBrowserProfile(real)) ? real : undefined;
}

/** Where the folder dialog starts when an entry's own folder isn't there: its root, or Steam's userdata. */
function rootFolder(entry: FolderAccess, places: FolderPlaces): string | undefined {
  const { root } = splitFolderPath(entry.path)!;
  if (root === GAME_ROOT) return undefined;
  return root === STEAM_CLOUD_ROOT ? (steamUserdata(places) ?? undefined) : places.roots[root];
}

/**
 * A game's install folder Tavora found by itself, for the user to confirm (the folder step): the one they chose before
 * (`chosen`), while it is still usable, else where a launcher says the game is (FolderPicker.installFolder), links
 * resolved. Only one that could be chosen (isUsableInstall). Null when there is none.
 */
export async function guessInstall(entry: FolderAccess, chosen: ChosenFolders, picker: Pick<FolderPicker, "places" | "installFolder">): Promise<string | null> {
  if (!isGameInstall(entry)) return null;
  const places = await picker.places();
  const before = await findFolder(entry, chosen, places);
  if (before) return before;
  const found = await picker.installFolder?.(splitFolderPath(entry.path)!.names[0]!).catch(() => undefined);
  const real = found ? await realpath(found).catch(() => null) : null;
  if (!real || !(await stat(real).catch(() => null))?.isDirectory()) return null;
  return (await isUsableInstall(entry, real, places)) ? real : null;
}

/**
 * Asks the user for an entry's folder: the real folder they picked, or null when they closed the dialog or picked one
 * the entry may not read (which they are told). An entry in AppData\Local or Roaming takes only the folder the manifest
 * names; when that is a link or behind one, the folder really there, but never another one in Local or Roaming, which
 * would be another program's (isRefusedFor). An entry in Steam's cloud saves takes only its game's folder in one of the
 * accounts (isRefusedFor too).
 */
async function pickFolder(entry: FolderAccess, start: string | undefined, picker: FolderPicker): Promise<string | null> {
  const picked = await picker.pick(start, entry);
  if (!picked) return null;
  const real = await realpath(picked).catch(() => null);
  if (!real || !(await stat(real).catch(() => null))?.isDirectory()) return null;
  const places = await picker.places();
  if (await mayChoose(entry, real, places)) return real;
  // The dialog opens in the folder itself, where the game's own folders (characters, worlds) invite a click: a folder
  // inside the one an entry in AppData\Local, Roaming or Steam's cloud saves takes stands for it. Only that exact folder
  // is ever taken, never one the user didn't pick their way into.
  // Not for a game's install folder, which any folder holding the game's files could stand for: there, only the folder
  // the user picked, so a pick never grants more than they saw.
  if (isConfirmedFolder(entry) && !isGameInstall(entry)) {
    for (let folder = path.dirname(real); folder !== path.dirname(folder); folder = path.dirname(folder)) {
      if (await mayChoose(entry, folder, places)) return folder;
    }
  }
  picker.refused(entry);
  return null;
}

/**
 * Whether a real folder may be the entry's: not refused for it, no browser profile, in AppData\Local or Roaming exactly
 * the one the manifest names, and for a game's install folder, one that holds the game's files (isUsableInstall).
 */
async function mayChoose(entry: FolderAccess, real: string, places: FolderPlaces): Promise<boolean> {
  if (isGameInstall(entry)) return isUsableInstall(entry, real, places);
  if (isRefusedFor(entry, real, places) || (await isBrowserProfile(real))) return false;
  return !isAppDataRoot(splitFolderPath(entry.path)?.root) || same(real) === same((await realDefault(entry, places)) ?? "");
}

/**
 * Where an entry's folder stands before a grant (the step that shows the folders, GrantDialog): `found` where Tavora
 * finds it by itself, `choose` for one in AppData\Local, Roaming or Steam's cloud saves that is there and the user picks
 * (confirmFolders), `missing` when it isn't there yet (a game not played yet, no Steam): the module waits for it.
 */
export type FolderChoice = "found" | "choose" | "missing";

export async function folderChoice(entry: FolderAccess, chosen: ChosenFolders, places: FolderPlaces): Promise<FolderChoice> {
  // A game's install folder: the folder step shows the one Tavora found (guessInstall), or Choose.
  if (isGameInstall(entry)) return (await findFolder(entry, chosen, places)) ? "found" : "missing";
  if (isConfirmedFolder(entry)) return (await usableDefault(entry, places)) ? "choose" : "missing";
  return (await findFolder(entry, chosen, places)) ? "found" : "missing";
}

/**
 * The folder dialog for one entry in AppData\Local, Roaming or Steam's cloud saves, before its grant: starts where the
 * manifest says (or at its root, or Steam's userdata, when that isn't there). The real folder chosen, or null.
 */
export async function chooseFolder(entry: FolderAccess, picker: FolderPicker, start?: string): Promise<string | null> {
  const places = await picker.places();
  return pickFolder(entry, start ?? (await usableDefault(entry, places)) ?? rootFolder(entry, places), picker);
}

/** The folders the user confirmed, by manifest path. Null: there was none to confirm, so any chosen before is forgotten. */
export type ConfirmedFolders = ReadonlyMap<string, string | null>;

/**
 * Before a grant is saved, asks the user to confirm each folder in AppData\Local, Roaming or Steam's cloud saves among
 * `entries`, starting at the one the manifest names: the folders chosen, or null when one wasn't. Asks nothing for
 * others. When the folder isn't there (a game not played yet, no Steam), there is nothing the user could choose, so the
 * dialog doesn't open: the rest can still be granted, and nothing is read there until the user chooses the folder
 * (findFolder, folders.choose). `picked`: folders the user already chose for this grant (chooseFolder), taken while the
 * entry may still have them; the dialog opens only for the rest.
 */
export async function confirmFolders(entries: readonly FolderAccess[], picker: FolderPicker, picked: ReadonlyMap<string, string> = new Map()): Promise<ConfirmedFolders | null> {
  const folders = new Map<string, string | null>();
  for (const entry of entries.filter(isConfirmedFolder)) {
    const places = await picker.places();
    const before = picked.get(entry.path);
    const real = before ? await realpath(before).catch(() => null) : null;
    if (real && same(real) === same(before!) && (await stat(real).catch(() => null))?.isDirectory() && (await mayChoose(entry, real, places))) {
      folders.set(entry.path, real);
      continue;
    }
    // A game's install folder is the one the user saw in the folder step (found or chosen there), never one Tavora
    // takes by itself now: without that, the module waits for it (folders.choose). One the step showed that can't be
    // used anymore (the game updated meanwhile) grants nothing, so the step shows where it stands now.
    if (isGameInstall(entry)) {
      if (before) return null;
      folders.set(entry.path, null);
      continue;
    }
    // A folder there that the entry may never read (a link into another program's folder, one that looks like a
    // browser profile, as Electron games' do) counts as not there: picking it could only be refused, which would hold
    // up the rest of the grant.
    const start = await usableDefault(entry, places);
    if (!start) {
      folders.set(entry.path, null);
      continue;
    }
    const chosen = await pickFolder(entry, start, picker);
    if (!chosen) return null;
    folders.set(entry.path, chosen);
  }
  return folders;
}

/**
 * What a module may do with a file: read it, see its name, or nothing. `parts` is its path inside the granted folder.
 * Nothing in a folder that starts with a dot (`.git/config`) and no name that often holds a secret (`.env.local`), by
 * name or by extension; isRefusedFolder keeps the granted folder itself out of a dot-folder. A name in `files` comes
 * before the extension, so it can be read whatever `names` says.
 */
export function kindOf(parts: readonly string[], entry: FolderAccess): "read" | "name" | null {
  if (hasDotFolder(parts.slice(0, -1))) return null;
  // A game's install folder: only the paths of `files` (installFileMatches keeps out secrets, shortcuts and keys).
  if (isGameInstall(entry)) return entry.files?.some((item) => installFileMatches(item, parts)) ? "read" : null;
  const name = parts.at(-1) ?? "";
  if (isSecretFileName(name)) return null;
  if (isListedName(name, entry)) return "read";
  const extension = path.extname(name).slice(1).toLowerCase();
  if (!extension) return null;
  if (entry.read?.includes(extension)) return KEY_EXTENSIONS.includes(extension) ? "name" : "read";
  if (entry.names?.includes(extension)) return "name";
  return null;
}

/**
 * Lists the files a module may see in a folder, subfolders too (MAX_FOLDER_LEVELS deep), with paths inside it joined
 * by `/`. Links and junctions are left out, so nothing outside the folder shows. Stops at MAX_FOLDER_FILES files or
 * MAX_FOLDER_DIRECTORIES folders, with `truncated`.
 */
export async function listFolder(base: string, entry: FolderAccess): Promise<FolderListing> {
  const files: FolderEntry[] = [];
  const queue: { dir: string; rel: string[] }[] = [{ dir: base, rel: [] }];
  let directories = 0;
  let truncated = false;
  while (queue.length > 0) {
    const { dir, rel } = queue.shift()!;
    if (++directories > MAX_FOLDER_DIRECTORIES) {
      truncated = true;
      break;
    }
    const items = await readdir(dir, { withFileTypes: true }).catch(() => []);
    // A browser profile's folder, or a game launcher's, shows nothing, as if it weren't there.
    if (isClosedListing(items)) continue;
    for (const item of items) {
      if (!isInsideName(item.name)) continue;
      let isDirectory = item.isDirectory();
      let isFile = item.isFile();
      if (item.isSymbolicLink()) {
        // A listing calls every reparse point a link, also a cloud file (OneDrive's files on demand); ask the file
        // itself, which says link only for real links and junctions.
        const info = await lstat(path.join(dir, item.name)).catch(() => null);
        if (!info || info.isSymbolicLink()) continue;
        isDirectory = info.isDirectory();
        isFile = info.isFile();
      }
      if (isDirectory) {
        // In a game's install folder, only the folders on the way to a path of `files`, so a big install lists fast.
        const leads = (!isGameInstall(entry) || installFolderLeads(entry.files ?? [], [...rel, item.name])) && !throughEpicLauncher([path.basename(base), ...rel, item.name]);
        if (leads && rel.length < MAX_FOLDER_LEVELS && !isProfileName(item.name) && !hasDotFolder([item.name])) queue.push({ dir: path.join(dir, item.name), rel: [...rel, item.name] });
        continue;
      }
      if (!isFile) continue;
      const inside = [...rel, item.name];
      const kind = kindOf(inside, entry);
      if (!kind) continue;
      if (files.length >= MAX_FOLDER_FILES) {
        truncated = true;
        break;
      }
      const info = await lstat(path.join(dir, item.name)).catch(() => null);
      if (!info?.isFile()) continue;
      files.push({ path: inside.join("/"), size: info.size, modifiedAt: Math.floor(info.mtimeMs), readable: kind === "read" });
    }
    if (truncated) break;
  }
  return { files, truncated };
}

/** A file or folder name inside the folder: like a manifest's folder names (isFolderName), but up to 255 characters. */
function isInsideName(name: string): boolean {
  return isFolderName(name, 255);
}

/** The parts of a path inside the folder a module gave, or null when it can't be one (`..`, a drive, a backslash...). */
export function insidePath(relative: unknown): string[] | null {
  if (typeof relative !== "string" || relative.length === 0 || relative.length > 2600) return null;
  const parts = relative.split("/");
  if (parts.length > MAX_FOLDER_LEVELS + 1 || !parts.every(isInsideName)) return null;
  return parts;
}

/**
 * A path inside the folder as it really is: its real place must be exactly the path asked for (case aside), so a
 * Windows short name (PASSWO~1.TXT for passwords.txtbackup), a link or a junction is never a way to another file.
 * Null when it isn't there or isn't that.
 */
export async function exactly(base: string, parts: string[]): Promise<string | null> {
  const full = path.join(base, ...parts);
  const real = await realpath(full).catch(() => null);
  return real && same(real) === same(full) && isInside(real, base) ? real : null;
}

/**
 * What to show in Explorer: the file itself, or (when it is gone) the folder it was in. Always inside the granted
 * folder, apart from the granted folder itself. It is only ever selected in its own folder, never opened.
 */
export interface RevealTarget {
  path: string;
  kind: "file" | "folder";
}

/**
 * Where folders.showInFolder shows a file: the same path and kind rules as a listing (a file kindOf knows,
 * the real place exactly the path asked for, so no `..`, drive, short name, link or junction leads out), and a file that
 * is gone shows the folder it was in, when that is exactly the path it should be and inside the folder. When there is
 * nothing to show (not even that folder) the answer is null, not an error, so the module can't tell by the answer which
 * subfolders exist: the same call, the same `null`, whether Explorer opened or not.
 */
export async function revealTarget(base: string, entry: FolderAccess, relative: unknown): Promise<RevealTarget | null> {
  const parts = insidePath(relative);
  if (!parts) throw new HostError("INVALID_PARAMS", "Not a file in this folder.");
  if (!kindOf(parts, entry)) throw new HostError("PERMISSION_DENIED", "This module may not see this kind of file.");
  // In a browser profile there is nothing to show, not even its folder.
  if (await inBrowserProfile(base, parts.slice(0, -1))) return null;
  const real = await exactly(base, parts);
  if (real && kindOf(path.relative(base, real).split(path.sep), entry)) {
    const info = await lstat(real).catch(() => null);
    if (info?.isFile()) return { path: real, kind: "file" };
  }
  // Not there (or not that file): its folder, which must itself be exactly where the path says, not a link out.
  const parent = parts.slice(0, -1);
  const folder = parent.length === 0 ? base : await exactly(base, parent);
  if (!folder || !(await stat(folder).catch(() => null))?.isDirectory()) return null;
  return { path: folder, kind: "folder" };
}

const reading = new Map<string, number>();
/** The listing running for each module and folder, shared by every panel of the module. */
const listings = new Map<string, Promise<FolderListing>>();
/** What every read costs at least of the budget, so many tiny or empty reads add up too. */
const MIN_READ_COST = 4096;
/** What each module read from its folders in the current minute (FOLDER_READ_BUDGET_BYTES), by `scope`. */
const budgets = new Map<string, { since: number; bytes: number }>();

/**
 * Counts `bytes` a module is about to read against its FOLDER_READ_BUDGET_BYTES per FOLDER_READ_WINDOW_MS, folders.read
 * and folders.readRange together: QUOTA_EXCEEDED when they don't fit in this minute anymore.
 */
export function spendReadBudget(scope: string, bytes: number, now = Date.now()): void {
  let budget = budgets.get(scope);
  if (!budget || now - budget.since >= FOLDER_READ_WINDOW_MS || now < budget.since) {
    if (budgets.size > 200) budgets.clear();
    budget = { since: now, bytes: 0 };
    budgets.set(scope, budget);
  }
  if (budget.bytes + bytes > FOLDER_READ_BUDGET_BYTES) throw new HostError("QUOTA_EXCEEDED", "Read too much from folders this minute. Try again in a minute.");
  budget.bytes += bytes;
}

/** Forgets what every module read (tests). */
export function resetReadBudgets(): void {
  budgets.clear();
}

/**
 * Opens one file a module may read in a folder for `use`: an extension of `read`, a name in `files` or (in a game's
 * install folder) a path in `files`, inside the folder once links are resolved, a file with one name, the one checked.
 * `scope` names the module, so one module can't hold up the others: two reads at a time each. The path and its kind
 * are checked, and the read taken, before the folder is looked up (`base`), so calls the module may not make, or
 * too many at once, cost the PC nothing.
 */
async function withFolderFile<T>(base: string | (() => Promise<string>), entry: FolderAccess, relative: unknown, scope: string, use: (handle: FileHandle, info: Stats) => Promise<T>): Promise<T> {
  const parts = insidePath(relative);
  if (!parts) throw new HostError("INVALID_PARAMS", "Not a file in this folder.");
  if (kindOf(parts, entry) !== "read") throw new HostError("PERMISSION_DENIED", "This module may not read this kind of file.");
  const active = reading.get(scope) ?? 0;
  if (active >= 2) throw new HostError("QUOTA_EXCEEDED", "Files are already being read. Try again.");
  reading.set(scope, active + 1);
  try {
    const folder = typeof base === "string" ? base : await base();
    // Missing, not exactly this file (a short name, a link) or in a browser profile: the same answer, so nothing can be
    // learned from it.
    const real = (await inBrowserProfile(folder, parts.slice(0, -1))) ? null : await exactly(folder, parts);
    if (!real || kindOf(path.relative(folder, real).split(path.sep), entry) !== "read") throw new HostError("BAD_REQUEST", "Can't find this file. It may have moved.");
    // Only the file just checked, not one swapped in since.
    const handle = await openChecked(real, async () => (await exactly(folder, parts)) === real);
    if (handle === "moved") throw new HostError("BAD_REQUEST", "Can't find this file. It may have moved.");
    if (handle === "changing") throw new HostError("BAD_REQUEST", "The file changed while being read. Try again.");
    try {
      const info = await handle.stat();
      if (!info.isFile()) throw new HostError("INVALID_PARAMS", "Not a file in this folder.");
      // A hard link can be a file outside the folder by another name: such a file is not read.
      if (info.nlink > 1) throw new HostError("BAD_REQUEST", "Can't find this file. It may have moved.");
      return await use(handle, info);
    } finally {
      await handle.close();
    }
  } finally {
    const left = (reading.get(scope) ?? 1) - 1;
    if (left) reading.set(scope, left);
    else reading.delete(scope);
  }
}

/** Reads `length` bytes from `offset` of an open file, fewer at its end. */
async function readAt(handle: FileHandle, offset: number, length: number): Promise<Buffer> {
  const bytes = Buffer.alloc(length);
  let size = 0;
  while (size < length) {
    const part = await handle.read(bytes, size, length - size, offset + size);
    if (!part.bytesRead) break;
    size += part.bytesRead;
  }
  return bytes.subarray(0, size);
}

/**
 * Reads one file a module may read in a folder (withFolderFile), at most MAX_FOLDER_READ_BYTES, unchanged while it was
 * read, within the module's read budget (spendReadBudget).
 */
export async function readFolderFile(base: string | (() => Promise<string>), entry: FolderAccess, relative: unknown, scope: string): Promise<Buffer> {
  return withFolderFile(base, entry, relative, scope, async (handle, info) => {
    if (info.size > MAX_FOLDER_READ_BYTES) throw new HostError("QUOTA_EXCEEDED", "This file is bigger than 50 MB.");
    spendReadBudget(scope, Math.max(info.size, MIN_READ_COST));
    const bytes = await readAt(handle, 0, info.size + 1);
    if (bytes.length !== info.size || (await handle.stat()).mtimeMs !== info.mtimeMs) throw new HostError("BAD_REQUEST", "The file changed while being read. Try again.");
    return bytes;
  });
}

/** The range folders.readRange asks for, or why it isn't one: whole numbers, `length` 1 to MAX_FOLDER_RANGE_BYTES. */
export function folderRange(value: { offset?: unknown; length?: unknown; ifModified?: unknown }): FolderRange {
  const { offset, length, ifModified } = value;
  if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) throw new HostError("INVALID_PARAMS", "offset must be a whole number of bytes, 0 or more.");
  if (typeof length !== "number" || !Number.isSafeInteger(length) || length < 1) throw new HostError("INVALID_PARAMS", "length must be a whole number of bytes, 1 or more.");
  if (length > MAX_FOLDER_RANGE_BYTES) throw new HostError("QUOTA_EXCEEDED", "Read at most 16 MB at a time.");
  if (ifModified !== undefined && (typeof ifModified !== "number" || !Number.isSafeInteger(ifModified) || ifModified < 0)) throw new HostError("INVALID_PARAMS", "ifModified must be the file's modifiedAt from folders.list.");
  return { offset, length, ...(ifModified !== undefined ? { ifModified } : {}) };
}

/**
 * Reads part of one file a module may read in a folder (withFolderFile), of any size: `length` bytes from `offset`,
 * fewer at its end; an offset past the end is INVALID_PARAMS. CONFLICT when the file isn't the one listed (`ifModified`,
 * its modifiedAt as a listing gives it) or changed while it was read, such as a game's update: list again. Within the
 * module's read budget (spendReadBudget).
 */
export async function readFolderRange(base: string | (() => Promise<string>), entry: FolderAccess, relative: unknown, range: FolderRange, scope: string): Promise<Buffer> {
  return withFolderFile(base, entry, relative, scope, async (handle, info) => {
    if (range.ifModified !== undefined && Math.floor(info.mtimeMs) !== range.ifModified) throw new HostError("CONFLICT", "The file changed. List the folder again.");
    if (range.offset > info.size) throw new HostError("INVALID_PARAMS", "offset is past the end of the file.");
    const length = Math.min(range.length, info.size - range.offset);
    spendReadBudget(scope, Math.max(length, MIN_READ_COST));
    const bytes = await readAt(handle, range.offset, length);
    const after = await handle.stat();
    if (bytes.length !== length || after.mtimeMs !== info.mtimeMs || after.size !== info.size) throw new HostError("CONFLICT", "The file changed while being read. List the folder again.");
    return bytes;
  });
}

/** Where a folder is and whether a module may read it now, without saying where. */
export function folderState(entry: FolderAccess | null, base: string | null): FolderState {
  if (!entry) return { found: false, reason: "not-granted" };
  return base ? { found: true } : { found: false, reason: "missing" };
}

/**
 * Watches a folder for files the module may see being added, changed or removed, and tells `notify` after a short
 * wait, with paths inside the folder. Paths too deep, of other kinds, or that lead out through a link are left out.
 * When the system can't say which file changed, or too many did, the notice asks the module to list again (`rescan`).
 */
export class FolderWatch {
  private watcher: FSWatcher | undefined;
  /** The paths seen since the last notice, each with whether it came, went or was renamed (not only changed). */
  private pending = new Map<string, boolean>();
  private rescan = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;

  constructor(
    private readonly folder: string,
    private readonly base: string,
    private readonly entry: FolderAccess,
    private readonly notify: (change: FolderChange) => void,
  ) {
    try {
      this.watcher = watch(base, { recursive: true, persistent: false }, (event, name) => this.saw(event, name ? String(name) : null));
      this.watcher.on("error", () => this.close());
    } catch {
      this.watcher = undefined;
    }
  }

  /** Whether the system watches the folder (it can't on some drives). */
  get watching(): boolean {
    return this.watcher !== undefined && !this.closed;
  }

  private saw(event: string, name: string | null): void {
    if (this.closed) return;
    if (name === null) this.rescan = true;
    else {
      const parts = name.split(/[\\/]/).filter(Boolean);
      // Nothing in a dot-folder is told, not even that something changed there, nor a folder by such a name itself.
      if (parts.length === 0 || hasDotFolder(parts.slice(0, -1))) return;
      if (kindOf(parts, this.entry)) {
        const inside = parts.join("/");
        if (parts.length <= MAX_FOLDER_LEVELS + 1) this.pending.set(inside, event === "rename" || this.pending.get(inside) === true);
      } else if (event === "rename" && !path.extname(parts.at(-1)!) && !hasDotFolder(parts.slice(-1)) && parts.length <= MAX_FOLDER_LEVELS) {
        // A folder added, removed, renamed or moved in may hold files of its own: only a listing finds them. A folder
        // that merely "changed" is the system saying a file in it did, which comes as a notice of its own.
        this.rescan = true;
      }
      if (this.pending.size > MAX_CHANGES) this.rescan = true;
    }
    this.timer ??= setTimeout(() => void this.flush(), CHANGE_WAIT_MS);
  }

  private async flush(): Promise<void> {
    this.timer = undefined;
    const seen = [...this.pending];
    const rescan = this.rescan;
    this.pending.clear();
    this.rescan = false;
    if (this.closed) return;
    if (rescan) {
      this.notify({ folder: this.folder, changed: [], removed: [], rescan: true });
      return;
    }
    const changed: FolderEntry[] = [];
    const removed: string[] = [];
    let unsure = false;
    for (const [name, renamed] of seen) {
      const parts = insidePath(name);
      if (!parts || (await inBrowserProfile(this.base, parts.slice(0, -1)))) continue;
      const full = path.join(this.base, ...parts);
      const info = await lstat(full).catch(() => null);
      if (!info) {
        // The system can name a file by its short name (PASSWO~1.TXT), which says nothing of what it really was: a
        // listing finds out instead of passing that name on. What had a name in `files` may have been a folder with
        // files of its own, which nothing else tells about when it was moved out: a listing finds out too.
        if (parts.some((part) => SHORT_NAME.test(part)) || isListedName(parts.at(-1)!, this.entry)) unsure = true;
        else removed.push(name);
        continue;
      }
      if (!info.isFile()) {
        // A new folder with the name of a file the module may see can hold files of its own, like any other (saw).
        if (renamed && info.isDirectory() && !hasDotFolder(parts.slice(-1))) unsure = true;
        continue;
      }
      // Exactly the file named, of a kind the module may see: never a short name or a link to another one.
      const real = await exactly(this.base, parts);
      const kind = real ? kindOf(path.relative(this.base, real).split(path.sep), this.entry) : null;
      if (!real || !kind) {
        // A short name of a file that is there may stand for one the module may see: a listing tells.
        if (parts.some((part) => SHORT_NAME.test(part))) unsure = true;
        continue;
      }
      changed.push({ path: name, size: info.size, modifiedAt: Math.floor(info.mtimeMs), readable: kind === "read" });
    }
    if (this.closed) return;
    if (unsure) this.notify({ folder: this.folder, changed: [], removed: [], rescan: true });
    else if (changed.length + removed.length > 0) this.notify({ folder: this.folder, changed, removed, rescan: false });
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.watcher?.close();
    this.watcher = undefined;
  }
}

/** The granted entry of a module for a manifest path, or null: the module asks for it now and the user said yes. */
export function grantedFolder(folders: readonly FolderAccess[] | undefined, allowed: ReadonlySet<string>, folder: unknown): FolderAccess | null {
  if (typeof folder !== "string") return null;
  const entry = (folders ?? []).find((item) => item.path === folder);
  return entry && allowed.has(folderKey(entry)) ? entry : null;
}

/** A folder's id (FileId), or null when it isn't there. */
const folderId = (folder: string): Promise<FileId | null> => stat(folder, { bigint: true }).catch(() => null);

/**
 * Whether the folder a module reads now is still the one watched since it had `id`, whatever the case of its name: the
 * watch's own path must lead there too, as it reads the changes there. Where ids tell nothing, the path does.
 */
async function stillWatched(now: string, watched: string, id: FileId): Promise<boolean> {
  if (!isFileId(id)) return same(now) === same(watched);
  const ids = await Promise.all([folderId(now), folderId(watched)]);
  return ids.every((other) => other !== null && sameFileId(other, id));
}

/** The folders of one module as Tavora serves them to its pages, the grant asked again on every call. */
export interface FolderHost {
  state(folder: unknown): Promise<FolderState>;
  list(folder: unknown): Promise<FolderListing>;
  read(folder: unknown, relative: unknown): Promise<Buffer>;
  /** Part of a file (readFolderRange). */
  readRange(folder: unknown, relative: unknown, range: FolderRange): Promise<Buffer>;
  /** What folders.showInFolder shows for a file (revealTarget), the grant asked again; the caller opens it. */
  reveal(folder: unknown, relative: unknown): Promise<RevealTarget | null>;
  /** Starts watching a granted folder that is there; null when it isn't, or the system can't watch it. */
  watch(folder: unknown, notify: (change: FolderChange) => void): Promise<FolderWatch | null>;
  /** Shows the system's folder dialog for a granted folder; true when the user chose one Tavora accepts. */
  choose(folder: unknown): Promise<boolean>;
  /**
   * For files.pickReadOnly's `near.folder`, granted or not: refuses a folder the manifest doesn't list without looking
   * at the PC. What it returns looks up where the picker starts (startFolder), and is for after the click was taken, so
   * the time a refused call takes says nothing about the folder. It never fails: undefined is the usual place.
   */
  pickerStart(near: PickNearFolder): () => Promise<string | undefined>;
}

export interface FolderHostOptions extends FolderPicker {
  /** The module's permissions.folders, as installed now. */
  folders(): readonly FolderAccess[] | undefined;
  /** The folderKeys the user granted and the module still asks for (grants.ts), asked on every call. */
  allowed(): ReadonlySet<string>;
  chosen: ChosenFolders;
  /** Names the module, for the read limit. */
  scope: string;
}

export function folderHost(options: FolderHostOptions): FolderHost {
  const granted = (folder: unknown) => grantedFolder(options.folders(), options.allowed(), folder);
  const need = (folder: unknown) => {
    const entry = granted(folder);
    if (!entry) throw new HostError("PERMISSION_DENIED", "This folder isn't allowed for this module.", { capability: "folders" });
    return entry;
  };
  const base = async (entry: FolderAccess) => {
    const found = await findFolder(entry, options.chosen, await options.places());
    if (!found) throw new HostError("BAD_REQUEST", "Can't find this folder. Show Tavora where it is.");
    return found;
  };
  return {
    state: async (folder) => {
      const entry = granted(folder);
      return folderState(entry, entry ? await findFolder(entry, options.chosen, await options.places()) : null);
    },
    list: async (folder) => {
      const entry = need(folder);
      const found = await base(entry);
      // One listing of a folder at a time per module: calls made meanwhile get the same answer, so a page can't keep
      // the system's file threads busy. Not one of the folder there was before the user chose another.
      const key = `${options.scope}|${folderKey(entry)}|${found}`;
      const running = listings.get(key);
      if (running) return running;
      const listing = listFolder(found, entry);
      listings.set(key, listing);
      try {
        return await listing;
      } finally {
        listings.delete(key);
      }
    },
    read: async (folder, relative) => {
      const entry = need(folder);
      return readFolderFile(() => base(entry), entry, relative, options.scope);
    },
    readRange: async (folder, relative, range) => {
      const entry = need(folder);
      return readFolderRange(() => base(entry), entry, relative, range, options.scope);
    },
    reveal: async (folder, relative) => {
      const entry = need(folder);
      const target = await revealTarget(await base(entry), entry, relative);
      // A grant taken back while the folder was looked at shows nothing.
      need(folder);
      return target;
    },
    watch: async (folder, notify) => {
      const entry = need(folder);
      const found = await findFolder(entry, options.chosen, await options.places());
      // Taken before the watch starts, so a folder put in its place meanwhile is never taken for it.
      const id = found ? await folderId(found) : null;
      if (!found || !id) return null;
      // A grant taken back, another folder chosen or put in its place, or none there anymore ends the watch at its next
      // change, which isn't told. One after another, so notices keep their order.
      let last = Promise.resolve();
      const tell = async (change: FolderChange) => {
        const now = granted(entry.path) ? await findFolder(entry, options.chosen, await options.places()) : null;
        const still = now !== null && (await stillWatched(now, found, id));
        if (!watcher.watching) return;
        if (still && granted(entry.path)) notify(change);
        else watcher.close();
      };
      const watcher = new FolderWatch(entry.path, found, entry, (change) => {
        last = last.then(() => tell(change)).catch(() => watcher.close());
      });
      return watcher.watching ? watcher : null;
    },
    choose: async (folder) => {
      const entry = need(folder);
      const places = await options.places();
      const found =
        (await findFolder(entry, options.chosen, places)) ??
        (isGameInstall(entry) ? ((await guessInstall(entry, options.chosen, options)) ?? undefined) : isConfirmedFolder(entry) ? await realDefault(entry, places) : undefined);
      // A grant taken back while the dialog was open takes nothing.
      const pick = async (start: string | undefined) => ((picked) => (granted(entry.path) ? picked : undefined))(await options.pick(start, entry));
      const real = await pickFolder(entry, found ?? rootFolder(entry, places), { ...options, pick });
      if (!real) return false;
      await options.chosen.set(entry.path, real);
      return true;
    },
    pickerStart: ({ folder, path: inside }) => {
      const entry = options.folders()?.find((item) => item.path === folder);
      if (!entry) throw new HostError("BAD_REQUEST", "near.folder isn't one of the manifest's permissions.folders.");
      if (inside !== undefined && !isPathInFolder(inside)) throw new HostError("INVALID_PARAMS", "near.path must name folders inside near.folder.");
      const names = inside?.split("/") ?? [];
      return async () => {
        try {
          return await startFolder(entry, names, options.chosen, await options.places());
        } catch {
          return undefined;
        }
      };
    },
  };
}

/**
 * Answers folders.read and folders.readRange from the module's own page: POST `{ folder, path }`, or with `offset` and
 * `length` (and `ifModified`) for part of the file, as JSON; the bytes back.
 */
export async function serveFolderFile(request: Request, folders: Pick<FolderHost, "read" | "readRange"> | undefined): Promise<Response> {
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" };
  const fail = (code: string, message: string, status: number) => Response.json({ error: { code, message } }, { status, headers });
  if (request.method !== "POST") return new Response(null, { status: 405, headers });
  if (!folders) return fail("UNKNOWN_METHOD", "Update Tavora to read folders.", 400);
  let body: { folder?: unknown; path?: unknown; offset?: unknown; length?: unknown; ifModified?: unknown };
  try {
    if (!request.body) throw Error();
    const text = (await readBody(request, 8192, "a folder request")).toString("utf8");
    body = JSON.parse(text) as typeof body;
    if (!body || typeof body !== "object") throw Error();
  } catch {
    return fail("INVALID_PARAMS", "Send { folder, path } as JSON.", 400);
  }
  try {
    const ranged = "offset" in body || "length" in body || "ifModified" in body;
    const bytes = ranged ? await folders.readRange(body.folder, body.path, folderRange(body)) : await folders.read(body.folder, body.path);
    return new Response(new Uint8Array(bytes), { headers: { ...headers, "Content-Type": "application/octet-stream" } });
  } catch (error) {
    const known = error instanceof HostError;
    const status = !known ? 400 : error.code === "BAD_REQUEST" ? 404 : error.code === "PERMISSION_DENIED" ? 403 : error.code === "CONFLICT" ? 409 : error.code === "QUOTA_EXCEEDED" ? 429 : 400;
    return fail(known ? error.code : "INTERNAL", known ? error.message : "Could not read this file.", status);
  }
}
