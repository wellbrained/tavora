// The games a module is made for, as the app shows them and its search finds them: each with a name and the other names
// people search for. The built-in list knows some games; `otherName` names the rest (the user's copy, or the catalog).
import type { ModuleGame } from "../shared/host-api";
import { catalogGame } from "./catalog";

/** A module's games by name; a game nothing can name goes by its id. */
export function moduleGames(ids: readonly string[], otherName: (id: string) => string | null | undefined): ModuleGame[] {
  return ids.map((id) => {
    const known = catalogGame(id);
    return { id, name: known?.name ?? otherName(id) ?? id, aliases: [...(known?.aliases ?? [])] };
  });
}
