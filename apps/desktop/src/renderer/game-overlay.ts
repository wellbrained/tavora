// The way to a game's own overlay, for the rail menu and the button joined to Start / Stop in the workspace header.
import type { WorkspaceView } from "../shared/host-api";
import { act, state } from "./host";

/**
 * Whether a workspace has a way to an overlay of its own (a game, while overlays are on in Settings and on Windows), and
 * whether it has the overlay already; null when there is none. `open` shows the Overlay page on it, adding it first when
 * the game has none (it starts as a copy of All games, so nothing changes over the game).
 */
export function gameOverlay(workspace: WorkspaceView | undefined): { added: boolean; open: () => Promise<void> } | null {
  const overlays = state.value!.gameOverlays;
  if (workspace?.kind !== "game" || !overlays.supported || !overlays.enabled) return null;
  const added = overlays.gameSetups.includes(workspace.id);
  return {
    added,
    async open() {
      if (!added && !(await act({ type: "add-game-overlay", workspaceId: workspace.id })).ok) return;
      await act({ type: "open-overlay-page", setup: workspace.id });
    },
  };
}
