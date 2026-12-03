// Ask for a module: one anonymous vote per PC and game (main/module-catalog.ts `ask`). The empty workspace's box and the
// end of the module library's For this game both use it, so the button turns into the same thanks everywhere.
import { computed } from "vue";
import { useTask } from "@tavora/official-ui/use-task";
import type { WorkspaceView } from "../../shared/host-api";
import { askKey, type AskedGame } from "../../shared/module-request";
import { act, state } from "../host";
import { t } from "../i18n";

/** A game workspace's game as Ask for a module names it: its Steam app id and Tavora's id (a game added by name has none). */
export function askedGameOf(workspace: Pick<WorkspaceView, "id" | "name" | "steamAppId">): AskedGame {
  return { name: workspace.name, steamAppId: workspace.steamAppId, gameId: workspace.id.startsWith("local-") ? null : workspace.id };
}

/** Whether the user asked already (`asked`), and the vote (`ask`, a `useTask`): a failure says so and the button stays. */
export function useAskModule(game: () => AskedGame | null) {
  const asked = computed(() => {
    const named = game();
    return named !== null && (state.value?.library.askedModules ?? []).includes(askKey(named));
  });
  const asker = useTask({ describe: () => t("error.generic") });
  async function ask() {
    const named = game();
    if (!named) return;
    const result = await asker.run(() => act({ type: "ask-module", ...named }, { quiet: true }));
    if (result && !result.ok) asker.fail(result.error);
  }
  return { asked, asker, ask };
}
