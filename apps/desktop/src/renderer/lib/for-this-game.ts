// The library's "For this game": which modules are listed there, and which view the library opens on.
// A module is made for the game when its manifest or its catalog listing names it; the main process decides both
// (`madeForGame` on an installed module, `fits` on a listing, see main/workspace-game.ts).
import type { CatalogModuleView, HostViewState } from "../../shared/host-api";
import { matchesModule } from "./module-games";

type ModuleState = HostViewState["modules"][number];

/** The installed modules made for the open workspace's game; `listed` are the catalog's modules for it. */
export function installedForGame(modules: readonly ModuleState[], listed: readonly Pick<CatalogModuleView, "id">[]): ModuleState[] {
  const ids = new Set(listed.map((module) => module.id));
  return modules.filter((module) => module.available && (module.madeForGame === true || ids.has(module.id)));
}

/** The catalog's modules for the game that are not installed. */
export function notInstalled<Listed extends Pick<CatalogModuleView, "id">>(listed: readonly Listed[], modules: readonly Pick<ModuleState, "id">[]): Listed[] {
  const installed = new Set(modules.map((module) => module.id));
  return listed.filter((module) => !installed.has(module.id));
}

/** Whether a catalog module matches what is typed in the library's search, its games' names too. */
export function matchesListing(module: Pick<CatalogModuleView, "id" | "name" | "description" | "publisher" | "games">, query: string): boolean {
  return matchesModule([module.name, module.description, module.id, module.publisher], module.games, query);
}

/**
 * The view the library opens on: a module page to show (`browse`) or a view asked for, else For this game when the
 * workspace's game has something to show, else All modules. Decided once, as the library opens.
 */
export function startView<Asked extends string>(request: { browse?: string | undefined; view?: Asked | undefined }, hasGameModules: boolean): Asked | "catalog" | "game" | "all" {
  if (request.browse) return "catalog";
  return request.view ?? (hasGameModules ? "game" : "all");
}
