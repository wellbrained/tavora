// Where Steam keeps a game's cloud saves on this PC, for the "Steam cloud" folders of permissions.folders
// (folder-access.ts, 2026-11-30): userdata\<account>\<app id>\remote in Steam's folder, and the folders below it.
// Everything else in userdata (the accounts' settings, screenshots, other games) is out of reach. The account is this
// PC's to know: it is looked up here, and never goes into a manifest, a grant or anything a module gets.

import { readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { isSteamCloudGameFolder, splitFolderPath, STEAM_CLOUD_ROOT, type FolderAccess } from "@tavora/module-schema";
import { isInside } from "./path-inside";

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

/**
 * The entry's folder in each account that has it, the account that used the game last first (by when Steam last
 * synced it). Only folders really there: never one a link or junction leads to. `userdata` is a real path.
 */
export async function steamCloudPlaces(entry: Pick<FolderAccess, "path">, userdata: string): Promise<string[]> {
  const below = belowAccount(entry);
  if (!below) return [];
  const accounts = (await readdir(userdata).catch(() => [])).filter((name) => ACCOUNT.test(name)).slice(0, MAX_ACCOUNTS);
  const found: { folder: string; used: number }[] = [];
  for (const account of accounts) {
    const folder = path.join(userdata, account, ...below);
    const real = await realpath(folder).catch(() => null);
    if (!real || same(real) !== same(folder)) continue;
    const info = await stat(real).catch(() => null);
    if (!info?.isDirectory()) continue;
    const synced = await stat(path.join(userdata, account, below[0]!, "remotecache.vdf")).catch(() => info);
    found.push({ folder: real, used: synced.mtimeMs });
  }
  return found.sort((a, b) => b.used - a.used).map(({ folder }) => folder);
}

/** Answers with what `find` found last, asking it again once that is older than `ms`. */
export function remembered<T>(find: () => Promise<T>, ms: number): () => Promise<T> {
  let last: { answer: Promise<T>; at: number } | undefined;
  return () => {
    if (!last || Date.now() - last.at >= ms) last = { answer: find(), at: Date.now() };
    return last.answer;
  };
}
