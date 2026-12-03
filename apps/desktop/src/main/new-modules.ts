// New modules for the user's games (decided 2026-12-03): catalog modules made for a game the user has, told about once.
// The whole catalog index is read on the PC (catalog-updates.ts), so the service never learns which games someone has.
// A module counts as new for the user when it names one of their games (a game workspace's, or a game they asked a
// module for whose workspace is gone), is not one of Tavora's own (`tavora.*`), isn't installed, and was never seen
// here. "Seen" is kept per PC (`pc.newModules`, PC_SETTINGS) by owner and id: every listed module the user isn't told
// about counts as seen at once, so a game added later doesn't bring a pile of old modules, and the very first look marks
// the whole catalog as seen, so nobody starts with a flood. Host only.
import { isModuleId } from "@tavora/module-schema";
import { askKey } from "../shared/module-request";
import type { CatalogEntry } from "./catalog-client";
import { liveWorkspaces, type Library } from "./library";
import { workspaceGameIds } from "./workspace-game";

/** Where it is kept in `library.pc`: `{ seen: [...] }`, `{ off: true }`, or nothing before the first look. */
const KEY = "newModules";
/** Keys kept at most; the catalog lists fewer modules (catalog-client.ts MAX_MODULES). */
export const MAX_SEEN_MODULES = 2000;
const OWNER = /^[0-9a-f]{32}$/;

/** An owner (a key fingerprint) and a module id. */
function isSeenKey(key: unknown): key is string {
  if (typeof key !== "string" || key.length > 200) return false;
  const at = key.indexOf(":");
  return OWNER.test(key.slice(0, at)) && isModuleId(key.slice(at + 1));
}

/** How a listed module is told apart: its owner (the account's first key) and id. */
export const seenKey = (owner: string, moduleId: string) => `${owner}:${moduleId}`;

type Saved = { off: true } | { seen: string[] } | null;

function saved(library: Pick<Library, "pc">): Saved {
  const value = library.pc[KEY];
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.off === true) return { off: true };
  if (!Array.isArray(record.seen)) return null;
  return { seen: [...new Set(record.seen.filter(isSeenKey))].slice(-MAX_SEEN_MODULES) };
}

function write(library: Pick<Library, "pc">, value: Saved): void {
  if (value) library.pc = { ...library.pc, [KEY]: value };
  else {
    const { [KEY]: _gone, ...rest } = library.pc;
    library.pc = rest;
  }
}

/** Tell me about new modules for my games (Settings > Modules): on unless the user turned it off. */
export function newModulesOn(library: Pick<Library, "pc">): boolean {
  const value = saved(library);
  return !(value && "off" in value);
}

/**
 * Turns the setting on or off; false when it already was. Off forgets what was seen, and on starts again from nothing,
 * so the next look marks the whole catalog as seen: what came out while it was off doesn't arrive all at once.
 */
export function setNewModulesOn(library: Pick<Library, "pc">, on: boolean): boolean {
  if (newModulesOn(library) === on) return false;
  write(library, on ? null : { off: true });
  return true;
}

/** The modules seen on this PC; null before the first look (or while the setting is off). */
export function seenModules(library: Pick<Library, "pc">): Set<string> | null {
  const value = saved(library);
  return value && "seen" in value ? new Set(value.seen) : null;
}

/**
 * The games the user has, as the catalog names them: each game workspace's ids, and the games they asked a module for
 * (module-request.ts keys: `steam:…`, `game:…`, `name:…`), which still count once that workspace is gone.
 */
export interface YourGames {
  /** Game ids of the live game workspaces, with the workspaces of each. */
  workspaces: Map<string, string[]>;
  /** Ask for a module keys. */
  asked: Set<string>;
}

export function yourGames(library: Library): YourGames {
  const workspaces = new Map<string, string[]>();
  for (const workspace of liveWorkspaces(library)) {
    for (const game of workspaceGameIds(workspace)) workspaces.set(game, [...(workspaces.get(game) ?? []), workspace.id]);
  }
  return { workspaces, asked: new Set(library.askedModules) };
}

/** One of the user's games a listing names: the game's id, and the workspaces of it (none for a game only asked for). */
export interface MatchedGame {
  id: string;
  /** The game's name as the listing gives it, when it does. */
  name: string | null;
  workspaceIds: string[];
}

/** The first of the user's games a listing names, or null; a listing for any game names none. */
export function matchedGame(entry: Pick<CatalogEntry, "games" | "gameInfo">, games: YourGames): MatchedGame | null {
  const info = (id: string) => entry.gameInfo.find((game) => game.id === id);
  for (const id of entry.games) {
    const workspaceIds = games.workspaces.get(id);
    if (workspaceIds) return { id, name: info(id)?.name ?? null, workspaceIds };
  }
  for (const id of entry.games) {
    const game = info(id);
    const keys = [`game:${id}`];
    if (game?.steamAppId != null) keys.push(askKey({ name: "", steamAppId: game.steamAppId, gameId: null }));
    if (game?.name) keys.push(askKey({ name: game.name, steamAppId: null, gameId: null }));
    if (keys.some((key) => games.asked.has(key))) return { id, name: game?.name ?? null, workspaceIds: [] };
  }
  return null;
}

export interface NewModule {
  entry: CatalogEntry;
  game: MatchedGame;
}

export interface NewModulesInput {
  games: YourGames;
  /** Ids of every module installed here, whatever its source. */
  installed: ReadonlySet<string>;
  seen: ReadonlySet<string>;
  /** The first key of a key's account (safety-lists.ts); without it every key is its own. */
  firstKey?: (key: string) => string;
}

/** The listings that are new for the user, in the index's order. */
export function findNewModules(index: readonly CatalogEntry[], input: NewModulesInput): NewModule[] {
  const owner = input.firstKey ?? ((key: string) => key);
  const found: NewModule[] = [];
  for (const entry of index) {
    if (entry.id.startsWith("tavora.") || input.installed.has(entry.id)) continue;
    if (input.seen.has(seenKey(owner(entry.owner), entry.id))) continue;
    const game = matchedGame(entry, input.games);
    if (game) found.push({ entry, game });
  }
  return found;
}

/**
 * A fresh look at the index: every listing that isn't new for the user counts as seen from now on (at the first look,
 * every listing). Keys of modules no longer listed stay: a module listed again, or an index asked for with or without
 * Tavora's own modules, is no news; only the oldest go past MAX_SEEN_MODULES. An empty index (a service with nothing
 * readable) says nothing, so it changes nothing, also at the first look. Whether anything changed, so the library is saved.
 */
export function noteIndex(library: Library, index: readonly CatalogEntry[], input: Omit<NewModulesInput, "seen">): boolean {
  if (!newModulesOn(library) || index.length === 0) return false;
  const before = seenModules(library);
  const owner = input.firstKey ?? ((key: string) => key);
  const fresh = before === null ? new Set<string>() : new Set(findNewModules(index, { ...input, seen: before }).map(({ entry }) => entry.id));
  const known = before ?? new Set<string>();
  const added = [...new Set(index.filter((entry) => !fresh.has(entry.id)).map((entry) => seenKey(owner(entry.owner), entry.id)))].filter((key) => isSeenKey(key) && !known.has(key));
  if (before !== null && added.length === 0) return false;
  write(library, { seen: [...known, ...added].slice(-MAX_SEEN_MODULES) });
  return true;
}

/** The user saw these listings (Mark as seen, or the module's page). Nothing before the first look. Whether it changed. */
export function markSeen(library: Pick<Library, "pc">, keys: readonly string[]): boolean {
  const seen = seenModules(library);
  if (!seen) return false;
  const added = keys.filter((key) => isSeenKey(key) && !seen.has(key));
  if (!added.length) return false;
  write(library, { seen: [...seen, ...added].slice(-MAX_SEEN_MODULES) });
  return true;
}
