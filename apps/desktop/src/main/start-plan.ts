import path from "node:path";
import type { StartGameLabel } from "../shared/host-api";
import { catalogIdFor } from "./installed-list";
import { EPIC_ID, matchInstalled, NOT_THE_GAME, type InstalledGame } from "./launcher-games";
import { gameProgramProblem } from "./game-program-check";

/**
 * How Start game starts a game (Tavora never touches the game's process): by asking Windows to open the game's launcher
 * link (Steam, Epic, Battle.net, the Xbox app) or the game's own file, as a double click does. Only fixed schemes, built
 * from ids that were checked; nothing comes from a module.
 */

export type StartLabel = StartGameLabel;

export type StartPlan = { open: "link"; url: string; label: StartLabel } | { open: "file"; file: string; label: StartLabel };

/** The game of a workspace, as far as starting it goes. */
export interface StartGame {
  name: string;
  steamAppId: number | null;
}

/** A Game Pass game lives in an XboxGames folder; its program can't be started from there, the Xbox app does it. */
const XBOX_GAMES = /\\xboxgames\\/i;

/** A file to open like a double click: an .exe on a drive, not Windows' app folder and not an installer or helper. */
function startableFile(file: string): boolean {
  return gameProgramProblem(file) === null && !NOT_THE_GAME.test(path.win32.basename(file));
}

/**
 * What to open to start this game, or null when Tavora doesn't know how. The program the user picked wins; else the game a
 * launcher installed (found by name and Steam id, as Game on this PC does). Windows' own list of programs only counts
 * for the built-in games, as in `installFolderOf`.
 */
export function startPlanOf(game: StartGame, picked: string | null, installed: readonly InstalledGame[]): StartPlan | null {
  if (picked) {
    if (gameProgramProblem(picked) !== null) return null;
    if (XBOX_GAMES.test(path.win32.normalize(picked))) return { open: "link", url: "msxbox://", label: "xbox" };
    return { open: "file", file: path.win32.normalize(picked), label: "start" };
  }
  const found = matchInstalled(
    game.name,
    installed.filter((item) => item.source !== "windows" || catalogIdFor(item.name, item.steamAppId) !== null),
    game.steamAppId,
  );
  if (!found) return null;
  switch (found.source) {
    case "steam":
      return found.steamAppId !== undefined && Number.isInteger(found.steamAppId) && found.steamAppId > 0 && found.steamAppId < 1e10
        ? { open: "link", url: `steam://rungameid/${found.steamAppId}`, label: "start" }
        : null;
    case "epic": {
      const ids = found.epic;
      if (!ids || ![ids.namespace, ids.itemId, ids.appName].every((id) => EPIC_ID.test(id))) return null;
      return { open: "link", url: `com.epicgames.launcher://apps/${ids.namespace}%3A${ids.itemId}%3A${ids.appName}?action=launch&silent=true`, label: "start" };
    }
    case "battlenet":
      return { open: "link", url: "battlenet://", label: "battlenet" };
    case "gog":
    case "windows":
      return startableFile(found.file) ? { open: "file", file: path.win32.normalize(found.file), label: "start" } : null;
  }
}
