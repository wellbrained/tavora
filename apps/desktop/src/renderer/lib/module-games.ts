// The games a module is made for, as the library shows, searches and sorts them.
import type { CatalogModuleView, HostViewState, ModuleGame, WorkspaceView } from "../../shared/host-api";
import { matchesGameName } from "./search";

type Workspaces = HostViewState["library"]["workspaces"];

/** How many games a card names; the rest are a number, with every name in its tooltip. */
export const MAX_GAME_TAGS = 2;

/** The games with the open workspace's first, so the names shown are the ones that matter here. */
export function openGameFirst(games: readonly ModuleGame[], open: Pick<WorkspaceView, "gameIds"> | undefined): ModuleGame[] {
  const here = (game: ModuleGame) => open?.gameIds.includes(game.id) ?? false;
  return [...games].sort((a, b) => Number(here(b)) - Number(here(a)));
}

/** The user's copy of a game when it has a picture to show (theirs or the game's own), else undefined. */
export function pictureOf(game: ModuleGame, workspaces: Workspaces): WorkspaceView | undefined {
  return Object.values(workspaces).find((workspace) => workspace.gameIds.includes(game.id) && (workspace.icon.kind === "image" || workspace.steamIcon !== null));
}

/** Whether what is typed is in one of a module's own texts, or names one of its games: by name, another name or id. */
export function matchesModule(texts: readonly (string | null)[], games: readonly ModuleGame[], query: string): boolean {
  const text = query.trim().toLocaleLowerCase();
  return (
    !text ||
    texts.some((value) => value?.toLocaleLowerCase().includes(text)) ||
    games.some((game) => [game.name, game.id, ...game.aliases].some((name) => matchesGameName(query, name)))
  );
}

/** The parts Community modules shows search results in: made for the open game, for any game, for other games. */
export type GameGroup = "here" | "any" | "other";
const GROUP_ORDER: GameGroup[] = ["here", "any", "other"];

export function gameGroup(module: Pick<CatalogModuleView, "games" | "fits">): GameGroup {
  if (!module.games.length) return "any";
  return module.fits ? "here" : "other";
}

/** The modules in the order of their groups; inside a group they keep theirs. */
export function byGameGroup<Listed extends Pick<CatalogModuleView, "games" | "fits">>(modules: readonly Listed[]): Listed[] {
  return GROUP_ORDER.flatMap((group) => modules.filter((module) => gameGroup(module) === group));
}
