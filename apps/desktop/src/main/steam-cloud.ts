// Where Steam keeps a game's cloud saves on this PC, for the "Steam cloud" folders of permissions.folders
// (folder-access.ts, 2026-11-30): userdata\<account>\<app id>\remote in Steam's folder, and the folders below it.
// Everything else in userdata (the accounts' settings, screenshots, other games) is out of reach. The account is this
// PC's to know: it is looked up here, and never goes into a manifest, a grant or anything a module gets.

import { readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { isSteamCloudGameFolder, splitFolderPath, STEAM_CLOUD_ROOT, type FolderAccess } from "@tavora/module-schema";
import { isInside } from "./path-inside";
import type { SteamDir } from "./steam-icons";

/** A Steam account's folder in userdata: its account number. Anything else there (`0`, `anonymous`) is no account. */
const ACCOUNT = /^[1-9][0-9]{0,9}$/;
/** Most accounts looked into on one PC. */
const MAX_ACCOUNTS = 200;

const same = (a: string) => (process.platform === "win32" ? a.toLowerCase() : a);

/** The way from an account's folder to the entry's; null for an entry elsewhere, or for an app id no module may read. */
function belowAccount(entry: Pick<FolderAccess, "path">): string[] | null {
  const split = splitFolderPath(entry.path);
  if (split?.root !== STEAM_CLOUD_ROOT || !isSteamCloudGameFolder(split.names)) return null;
  const [app, ...below] = split.names;
  return [app!, "remote", ...below];
}

/** Whether a real folder is the entry's in one of the accounts: exactly that one, not one above or below it. */
export function isSteamCloudPlace(entry: Pick<FolderAccess, "path">, real: string, userdata: string): boolean {
  const below = belowAccount(entry);
  if (!below || !isInside(real, userdata)) return false;
  const [account, ...rest] = path.relative(userdata, real).split(path.sep);
  return ACCOUNT.test(account!) && same(rest.join(path.sep)) === same(below.join(path.sep));
}

/** An entry's folder in one account, and when Steam last synced the game there. */
export interface SteamCloudPlace {
  folder: string;
  syncedAt: number;
}

/**
 * The entry's folder in each account that has it, the account that used the game last first (by when Steam last
 * synced it). Only folders really there: never one a link or junction leads to. `userdata` is a real path.
 */
export async function steamCloudPlaces(entry: Pick<FolderAccess, "path">, userdata: string): Promise<SteamCloudPlace[]> {
  const below = belowAccount(entry);
  if (!below) return [];
  const accounts = (await readdir(userdata).catch(() => [])).filter((name) => ACCOUNT.test(name)).slice(0, MAX_ACCOUNTS);
  const found: SteamCloudPlace[] = [];
  for (const account of accounts) {
    const folder = path.join(userdata, account, ...below);
    const real = await realpath(folder).catch(() => null);
    if (!real || same(real) !== same(folder)) continue;
    const info = await stat(real).catch(() => null);
    if (!info?.isDirectory()) continue;
    const synced = await stat(path.join(userdata, account, below[0]!, "remotecache.vdf")).catch(() => info);
    found.push({ folder: real, syncedAt: synced.mtimeMs });
  }
  return found.sort((a, b) => b.syncedAt - a.syncedAt);
}

/** How long a Steam folder the registry named counts before it is looked up again, and how long "not found" or a guess does. */
const FOUND_MS = 5 * 60_000;
const NOT_FOUND_MS = 60_000;

/** Steam's folder now, and every one found since Tavora started (the one now too). */
export interface SteamFolders {
  current: string | null;
  seen: readonly string[];
}

/**
 * Looks up Steam's folder with `find`, not on every call. When a later lookup finds none or only guesses (the registry
 * didn't answer), the one the registry named before still counts. A guess is looked up again as soon as "not found" is,
 * so an old copy in Program Files doesn't hide the real folder for long. Every folder found since Tavora started stays
 * in `seen`, also when a lookup finds another (that old copy, or Steam moved), so the userdata of each stays shut for
 * other entries (folder-access.ts).
 */
export function steamFolderFinder(find: () => Promise<SteamDir | null>): () => Promise<SteamFolders> {
  let known: SteamDir | null = null;
  const seen = new Map<string, string>();
  let asking: Promise<SteamFolders> | undefined;
  let until = 0;
  return () => {
    if (asking && Date.now() < until) return asking;
    until = Date.now() + FOUND_MS;
    asking = find()
      .catch(() => null)
      .then((found) => {
        if (found) {
          if (!found.guessed || !known || known.guessed) known = found;
          seen.set(same(path.resolve(found.dir)), found.dir);
        }
        if (!found || found.guessed) until = Math.min(until, Date.now() + NOT_FOUND_MS);
        return { current: known?.dir ?? null, seen: [...seen.values()] };
      });
    return asking;
  };
}
