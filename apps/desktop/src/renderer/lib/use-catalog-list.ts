// The catalog's list for the open workspace, loaded when asked, and the last answer per workspace for its game's
// modules: the library decides what to open on from it before the list is in again.
import { computed, shallowRef } from "vue";
import { useTask } from "@tavora/official-ui/use-task";
import type { CatalogListResult, CatalogModuleView } from "../../shared/host-api";
import { api, state } from "../host";
import { madeForWorkspace } from "./game-picker";

const seen = new Map<string, CatalogModuleView[]>();

/** Keeps the modules for the workspace's game from a list answered for it; any other answer forgets them. */
export function rememberCatalog(workspaceId: string, result: CatalogListResult): void {
  if (result.status === "ok") seen.set(workspaceId, madeForWorkspace(result.modules));
  else seen.delete(workspaceId);
}

/** The modules for the workspace's game as last listed, or none. */
export const rememberedForGame = (workspaceId: string): CatalogModuleView[] => seen.get(workspaceId) ?? [];

export function useCatalogList() {
  const result = shallowRef<CatalogListResult | null>(null);
  /** A retry while one is on its way keeps only the newest answer, and a load that threw ends as `failed`. */
  const loader = useTask({ mode: "latest" });
  async function load(): Promise<void> {
    result.value = null;
    const workspaceId = state.value?.currentWorkspaceId ?? null;
    const next = await loader.run(() => api.browseCatalog());
    if (!next) return;
    result.value = next;
    if (workspaceId && state.value?.currentWorkspaceId === workspaceId) rememberCatalog(workspaceId, next);
  }
  /** Why there is no list: the service's own status, or `unreachable` when the request itself failed. */
  const problem = computed(() => (loader.state.value.status === "failed" ? "unreachable" : result.value && result.value.status !== "ok" ? result.value.status : null));
  return { result, loader, problem, load };
}

export type CatalogList = ReturnType<typeof useCatalogList>;
